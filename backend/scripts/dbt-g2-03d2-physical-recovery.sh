#!/usr/bin/env bash
# Mandatory disposable CI recovery drill. Never restores into the source DB.
set -euo pipefail
test "${CI:-}" = true
test "${GITHUB_ACTIONS:-}" = true
test ! -e ../.env
test ! -L ../.env
test ! -e .env
test ! -L .env
: "${DBT_CONTAINER_ID:?}" "${WITNESS_CONTAINER_ID:?}" "${DBT_PORT:?}" "${WITNESS_PORT:?}" "${LEGACY_PORT:?}" "${RUNNER_TEMP:?}"
test "$DBT_CONTAINER_ID" != "$WITNESS_CONTAINER_ID"
for p in "$DBT_PORT" "$WITNESS_PORT" "$LEGACY_PORT"; do
  [[ "$p" =~ ^[0-9]{4,5}$ ]]
  (( 10#$p > 1024 && 10#$p <= 65535 ))
done
test "$DBT_PORT" != "$WITNESS_PORT"
test "$DBT_PORT" != "$LEGACY_PORT"
test "$WITNESS_PORT" != "$LEGACY_PORT"
verify_fixture() {
  local id=$1 port=$2 marker=$3
  [[ "$id" =~ ^[a-f0-9]{64}$ ]]
  test "$(docker inspect --format '{{.Config.Image}}' "$id")" = postgres:16
  test "$(docker inspect --format '{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}' "$id")" = "$port"
  docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$id" | grep -Fxq "POSTGRES_PASSWORD=$marker"
}
verify_fixture "$DBT_CONTAINER_ID" "$DBT_PORT" ci_only_dbt_bootstrap_password
verify_fixture "$WITNESS_CONTAINER_ID" "$WITNESS_PORT" ci_only_dbt_witness_bootstrap_password
registry() {
  docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_registry_test -v ON_ERROR_STOP=1 -qAt -c "$1"
}
witness() {
  docker exec "$WITNESS_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_witness_test -v ON_ERROR_STOP=1 -qAt -c "$1"
}
binding="SELECT credential_generation::text || ':' || secret_reference FROM dbt_registry.tenant_registry WHERE organization_id=1"
test "$(registry "$binding")" = "11:fixture-a-11"
test "$(witness "$binding")" = "11:fixture-a-11"
archive=$(mktemp "$RUNNER_TEMP/dbt-registry-old.XXXXXX")
trap 'rm -f "$archive"' EXIT
docker exec "$DBT_CONTAINER_ID" pg_dump -U postgres --format=custom --dbname=fmr_dbt_registry_test > "$archive"
test -s "$archive"
before=$(registry 'SELECT pg_postmaster_start_time()::text')
witness_before=$(witness 'SELECT pg_postmaster_start_time()::text')
test -n "$before"
test -n "$witness_before"
run_node() {
  env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node "$@"
}
run_node scripts/dbt-g2-03d2-advance.cjs
test "$(registry "$binding")" = "12:fixture-a-12"
test "$(witness "$binding")" = "12:fixture-a-12"
docker restart --time 10 "$DBT_CONTAINER_ID" >/dev/null
ready=false
for ((i=0;i<30;i++)); do
  if docker exec "$DBT_CONTAINER_ID" pg_isready -U postgres -d fmr_dbt_registry_test >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
test "$ready" = true
# Dynamic Docker port publishing can change across a container restart.
# Internal socket readiness alone does not establish host-side TCP readiness.
old_port="$DBT_PORT"
DBT_PORT=$(docker inspect --format '{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}' "$DBT_CONTAINER_ID")
[[ "$DBT_PORT" =~ ^[0-9]{4,5}$ ]]
(( 10#$DBT_PORT > 1024 && 10#$DBT_PORT <= 65535 ))
test "$DBT_PORT" != "$WITNESS_PORT"
test "$DBT_PORT" != "$LEGACY_PORT"
verify_fixture "$DBT_CONTAINER_ID" "$DBT_PORT" ci_only_dbt_bootstrap_password
verify_fixture "$WITNESS_CONTAINER_ID" "$WITNESS_PORT" ci_only_dbt_witness_bootstrap_password
printf 'DBT_RESTART_HOST_PORT before=%s after=%s\n' "$old_port" "$DBT_PORT"
run_node - <<'JS'
const assert=require("node:assert/strict");
const {setTimeout:delay}=require("node:timers/promises");
const {generation}=require("./scripts/dbt-g2-03d2-support.cjs");
(async()=>{
 const deadline=Date.now()+15000;
 for(;;){
  let observed;
  try{observed=await generation("current","1");}
  catch(e){
   if(!["ECONNREFUSED","ECONNRESET","57P03"].includes(e.code)||Date.now()>=deadline)throw e;
   await delay(250);continue;
  }
  assert.deepEqual(observed,{generation:"12",secret_reference:"fixture-a-12"});
  break;
 }
 assert.deepEqual(await generation("witness","1"),{generation:"12",secret_reference:"fixture-a-12"});
 console.log("DBT_RESTART_AUTHENTICATED_HOST_READY");
})().catch(e=>{console.error(e);process.exitCode=1;});
JS
after=$(registry 'SELECT pg_postmaster_start_time()::text')
test -n "$after"
test "$after" != "$before"
test "$(witness 'SELECT pg_postmaster_start_time()::text')" = "$witness_before"
test "$(registry "$binding")" = "12:fixture-a-12"
test "$(witness "$binding")" = "12:fixture-a-12"
echo "DBT_POSTGRES_RESTART_VERIFIED"
# The restored registry is a new scratch database. Never overwrite source
# registry, tenant operational databases, legacy service or witness.
docker exec -i "$DBT_CONTAINER_ID" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE DATABASE fmr_dbt_restore_test TEMPLATE template0;
REVOKE ALL ON DATABASE fmr_dbt_restore_test FROM PUBLIC;
GRANT CONNECT ON DATABASE fmr_dbt_restore_test TO fmr_dbt_registry_reader, fmr_dbt_registry_writer;
SQL
docker exec -i "$DBT_CONTAINER_ID" pg_restore -U postgres --exit-on-error --single-transaction --dbname=fmr_dbt_restore_test < "$archive"
test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_restore_test -v ON_ERROR_STOP=1 -qAt -c "$binding")" = "11:fixture-a-11"
test "$(registry "$binding")" = "12:fixture-a-12"
test "$(witness "$binding")" = "12:fixture-a-12"
echo "DBT_OBSOLETE_ARCHIVE_RESTORED"
drill_results="$RUNNER_TEMP/dbt-physical-recovery.tap"
run_node --test scripts/dbt-g2-03d2-physical-check.cjs | tee "$drill_results"
node - "$drill_results" <<'JS'
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:2,pass:2,fail:0,cancelled:0,skipped:0,todo:0});
JS
cat "$drill_results" >> "$RUNNER_TEMP/backend-tests.tap"
test "$(registry "$binding")" = "12:fixture-a-12"
test "$(witness "$binding")" = "12:fixture-a-12"
test "$(witness 'SELECT pg_postmaster_start_time()::text')" = "$witness_before"
echo "DBT_PHYSICAL_RECOVERY_VERIFIED"
