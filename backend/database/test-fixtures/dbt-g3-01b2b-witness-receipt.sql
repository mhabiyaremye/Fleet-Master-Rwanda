-- Disposable witness only. Freeze committed intent ownership; reconciliation
-- applies an immutable receipt, not a new credential decision by a worker.
\set ON_ERROR_STOP on
\connect fmr_dbt_witness_test
BEGIN;
CREATE OR REPLACE FUNCTION dbt_rotation.claim_intent(p_org bigint,p_op uuid,p_worker uuid,p_fence bigint,p_new_worker uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $claim$
 WITH claimed AS (
  UPDATE dbt_rotation.intent SET worker_id=p_new_worker,fence=fence+1
  WHERE organization_id=p_org AND operation_id=p_op AND worker_id=p_worker
   AND fence=p_fence AND fence<9223372036854775807 AND p_new_worker IS NOT NULL AND p_new_worker<>p_worker
   AND phase IN ('reserved','preparation_recorded')
  RETURNING 1
 )
 SELECT EXISTS(SELECT 1 FROM claimed);
$claim$;

-- Expose only a committed, exact, current witness receipt; no raw secrets,
-- no unrestricted ledger reads or write capability for this reader.
CREATE VIEW dbt_rotation.committed_receipt AS
 SELECT i.organization_id,pg_catalog.jsonb_build_object(
  'organizationId',i.organization_id::text,'environment',i.environment,
  'operationId',i.operation_id::text,'workerId',i.worker_id::text,'fence',i.fence::text,
  'locatorId',i.locator_id,'endpointId',i.endpoint_id,'database',i.database_id,
  'previousGeneration',i.previous_generation::text,'nextGeneration',i.next_generation::text,
  'previousReference',i.previous_reference,'nextReference',i.next_reference,
  'previousLogin',i.previous_login,'nextLogin',i.next_login,
  'approvalReference',i.approval_reference,'policyVersion',i.policy_version,
  'phase',i.phase) AS receipt
 FROM dbt_rotation.intent i JOIN dbt_registry.tenant_registry r
 ON r.organization_id=i.organization_id AND r.environment=i.environment AND r.locator_id=i.locator_id
 AND r.endpoint_id=i.endpoint_id AND r.status='ready' AND r.credential_generation=i.next_generation
 AND r.secret_reference=i.next_reference
 WHERE i.phase='witness_committed' AND i.witness_committed_at IS NOT NULL
 AND i.publication_evidence=pg_catalog.jsonb_build_object(
  'environment',i.environment,'organizationId',i.organization_id::text,'locatorId',i.locator_id,
  'endpointId',i.endpoint_id,'database',i.database_id,'credentialGeneration',i.next_generation::text,
  'secretReference',i.next_reference,'login',i.next_login,'sessionLogin',i.next_login,
  'organizationStatus','active','runtimeRestricted',true,'schemaCompatible',true,
  'authorityImmutable',true,'privilegesEquivalent',true,'probePassed',true);
REVOKE ALL ON dbt_rotation.committed_receipt FROM PUBLIC;
GRANT USAGE ON SCHEMA dbt_rotation TO fmr_dbt_registry_reader;
GRANT SELECT ON dbt_rotation.committed_receipt TO fmr_dbt_registry_reader;
COMMIT;
