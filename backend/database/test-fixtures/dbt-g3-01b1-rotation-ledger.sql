-- Disposable witness service only. No publication or credential change.
\set ON_ERROR_STOP on
\connect fmr_dbt_witness_test
BEGIN;
CREATE SCHEMA dbt_rotation;
REVOKE ALL ON SCHEMA dbt_rotation FROM PUBLIC;
CREATE TABLE dbt_rotation.intent (
 organization_id bigint PRIMARY KEY CHECK (organization_id>0),
 operation_id uuid NOT NULL UNIQUE,
 environment text NOT NULL CHECK (environment='test'),
 locator_id text NOT NULL,
 endpoint_id text NOT NULL,
 database_id text NOT NULL,
 previous_generation bigint NOT NULL CHECK(previous_generation>0),
 next_generation bigint NOT NULL CHECK(next_generation::numeric=previous_generation::numeric+1),
 previous_reference text NOT NULL,
 next_reference text NOT NULL CHECK(next_reference<>previous_reference),
 previous_login text NOT NULL,
 next_login text NOT NULL CHECK(next_login<>previous_login),
 approval_reference text NOT NULL,
 policy_version text NOT NULL,
 worker_id uuid NOT NULL,
 fence bigint NOT NULL DEFAULT 1 CHECK(fence>0),
 phase text NOT NULL DEFAULT 'reserved' CHECK(phase IN ('reserved','preparation_recorded')),
 created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
REVOKE ALL ON dbt_rotation.intent FROM PUBLIC;
GRANT USAGE ON SCHEMA dbt_rotation TO fmr_dbt_registry_owner,fmr_dbt_registry_writer;
GRANT SELECT ON dbt_rotation.intent TO fmr_dbt_registry_owner,fmr_dbt_registry_writer;
GRANT INSERT (organization_id,operation_id,environment,locator_id,endpoint_id,database_id,previous_generation,next_generation,previous_reference,next_reference,previous_login,next_login,approval_reference,policy_version,worker_id) ON dbt_rotation.intent TO fmr_dbt_registry_owner;
GRANT UPDATE (worker_id,fence,phase) ON dbt_rotation.intent TO fmr_dbt_registry_owner;

CREATE FUNCTION dbt_rotation.reserve_intent(
 p_org bigint,p_op uuid,p_locator text,p_endpoint text,p_database text,
 p_previous bigint,p_next bigint,p_previous_ref text,p_next_ref text,
 p_previous_login text,p_next_login text,p_approval text,p_policy text,p_worker uuid
) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $reserve$
 WITH reserved AS (
  INSERT INTO dbt_rotation.intent
   (organization_id,operation_id,environment,locator_id,endpoint_id,database_id,previous_generation,next_generation,previous_reference,next_reference,previous_login,next_login,approval_reference,policy_version,worker_id)
  SELECT p_org,p_op,'test',p_locator,p_endpoint,p_database,p_previous,p_next,p_previous_ref,p_next_ref,p_previous_login,p_next_login,p_approval,p_policy,p_worker
  FROM dbt_registry.tenant_registry r
  WHERE r.organization_id=p_org AND r.environment='test' AND r.status='ready'
   AND r.locator_id=p_locator AND r.endpoint_id=p_endpoint
   AND r.credential_generation=p_previous AND r.secret_reference=p_previous_ref
   AND p_previous>0 AND p_next::numeric=p_previous::numeric+1
   AND p_next_ref<>p_previous_ref AND p_next_login<>p_previous_login
   AND p_op IS NOT NULL AND p_worker IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY[p_locator,p_endpoint,p_database,p_previous_ref,p_next_ref,p_previous_login,p_next_login,p_approval,p_policy]) AS item(value)
                   WHERE value IS NULL OR value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$')
  ON CONFLICT DO NOTHING RETURNING 1
 )
 SELECT EXISTS(SELECT 1 FROM reserved);
$reserve$;

-- Explicit recovery claim; not a timed lease or automatic takeover.
-- Caller authorization is outside this synthetic SQL contract.
CREATE FUNCTION dbt_rotation.claim_intent(p_org bigint,p_op uuid,p_worker uuid,p_fence bigint,p_new_worker uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $claim$
 WITH claimed AS (
  UPDATE dbt_rotation.intent SET worker_id=p_new_worker,fence=fence+1
  WHERE organization_id=p_org AND operation_id=p_op AND worker_id=p_worker
   AND fence=p_fence AND fence<9223372036854775807 AND p_new_worker IS NOT NULL AND p_new_worker<>p_worker
  RETURNING 1
 )
 SELECT EXISTS(SELECT 1 FROM claimed);
$claim$;

-- This is only recording preparation intent, NOT authenticated validation,
-- publication, permission to perform side effects or a final outcome.
CREATE FUNCTION dbt_rotation.record_preparation(p_org bigint,p_op uuid,p_worker uuid,p_fence bigint)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $prepare$
 WITH recorded AS (
  UPDATE dbt_rotation.intent SET phase='preparation_recorded'
  WHERE organization_id=p_org AND operation_id=p_op AND worker_id=p_worker
   AND fence=p_fence
   AND phase='reserved'
  RETURNING 1
 )
 SELECT EXISTS(SELECT 1 FROM recorded);
$prepare$;
ALTER FUNCTION dbt_rotation.reserve_intent(bigint,uuid,text,text,text,bigint,bigint,text,text,text,text,text,text,uuid) OWNER TO fmr_dbt_registry_owner;
ALTER FUNCTION dbt_rotation.claim_intent(bigint,uuid,uuid,bigint,uuid) OWNER TO fmr_dbt_registry_owner;
ALTER FUNCTION dbt_rotation.record_preparation(bigint,uuid,uuid,bigint) OWNER TO fmr_dbt_registry_owner;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA dbt_rotation FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA dbt_rotation TO fmr_dbt_registry_writer;
COMMIT;
