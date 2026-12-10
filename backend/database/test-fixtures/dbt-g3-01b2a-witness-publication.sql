-- Disposable witness only; run after the previous rotation ledger drill.
\set ON_ERROR_STOP on
\connect fmr_dbt_witness_test
BEGIN;
ALTER TABLE dbt_rotation.intent DROP CONSTRAINT intent_phase_check;
ALTER TABLE dbt_rotation.intent ADD CONSTRAINT intent_phase_check
 CHECK (phase IN ('reserved','preparation_recorded','witness_committed'));
ALTER TABLE dbt_rotation.intent ADD COLUMN publication_evidence jsonb;
ALTER TABLE dbt_rotation.intent ADD COLUMN witness_committed_at timestamptz;
ALTER TABLE dbt_rotation.intent ADD CONSTRAINT intent_publication_evidence_check
 CHECK ((phase='witness_committed' AND publication_evidence IS NOT NULL AND witness_committed_at IS NOT NULL)
     OR (phase<>'witness_committed' AND publication_evidence IS NULL AND witness_committed_at IS NULL));
GRANT UPDATE (publication_evidence,witness_committed_at) ON dbt_rotation.intent TO fmr_dbt_registry_owner;
-- Existing unfenced witness advancement must no longer be callable by the
-- ordinary fixture writer. Primary-registry publication is a separate gate.
REVOKE EXECUTE ON FUNCTION dbt_registry.advance_generation(bigint,text,bigint,bigint,text,text) FROM fmr_dbt_registry_writer;

-- Evidence is supplied by the trusted controller after real prepublication
-- validation. SQL matches the exact immutable intent; it cannot independently
-- authenticate a remote connection or establish caller authorization.
CREATE FUNCTION dbt_rotation.publish_witness(
 p_org bigint,p_op uuid,p_worker uuid,p_fence bigint,p_evidence jsonb
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $publish$
DECLARE
 i dbt_rotation.intent%ROWTYPE;
 expected jsonb;
BEGIN
 SELECT * INTO i FROM dbt_rotation.intent
 WHERE organization_id=p_org AND operation_id=p_op AND worker_id=p_worker
   AND fence=p_fence
   AND phase='preparation_recorded'
 FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 expected:=pg_catalog.jsonb_build_object(
  'environment',i.environment,'organizationId',i.organization_id::text,
  'locatorId',i.locator_id,'endpointId',i.endpoint_id,'database',i.database_id,
  'credentialGeneration',i.next_generation::text,'secretReference',i.next_reference,
  'login',i.next_login,'sessionLogin',i.next_login,'organizationStatus','active',
  'runtimeRestricted',true,'schemaCompatible',true,'authorityImmutable',true,
  'privilegesEquivalent',true,'probePassed',true);
 IF p_evidence IS DISTINCT FROM expected THEN RETURN false; END IF;

 UPDATE dbt_registry.tenant_registry
 SET credential_generation=i.next_generation,secret_reference=i.next_reference
 WHERE organization_id=i.organization_id AND environment=i.environment
   AND locator_id=i.locator_id AND endpoint_id=i.endpoint_id AND status='ready'
   AND credential_generation=i.previous_generation AND secret_reference=i.previous_reference
   AND i.next_generation::numeric=i.previous_generation::numeric+1;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE dbt_rotation.intent SET phase='witness_committed',
  publication_evidence=expected,witness_committed_at=pg_catalog.clock_timestamp()
 WHERE organization_id=i.organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'rotation intent disappeared'; END IF;
 RETURN true;
END;
$publish$;
ALTER FUNCTION dbt_rotation.publish_witness(bigint,uuid,uuid,bigint,jsonb) OWNER TO fmr_dbt_registry_owner;
REVOKE ALL ON FUNCTION dbt_rotation.publish_witness(bigint,uuid,uuid,bigint,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dbt_rotation.publish_witness(bigint,uuid,uuid,bigint,jsonb) TO fmr_dbt_registry_writer;
COMMIT;
