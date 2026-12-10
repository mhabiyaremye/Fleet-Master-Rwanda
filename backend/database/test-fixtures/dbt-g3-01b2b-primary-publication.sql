-- Disposable primary only. This narrowly scoped fixture authorizes one
-- synthetic A transition. Trusted reconciler must read the independent
-- witness before invoking it; SQL alone cannot attest remote provenance.
\set ON_ERROR_STOP on
\connect fmr_dbt_registry_test
BEGIN;
CREATE SCHEMA dbt_rotation;
REVOKE ALL ON SCHEMA dbt_rotation FROM PUBLIC;
CREATE TABLE dbt_rotation.publication (
 organization_id bigint PRIMARY KEY CHECK(organization_id=1),
 operation_id uuid NOT NULL UNIQUE,
 receipt jsonb NOT NULL,
 committed_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
REVOKE ALL ON dbt_rotation.publication FROM PUBLIC;
GRANT USAGE ON SCHEMA dbt_rotation TO fmr_dbt_registry_owner,fmr_dbt_registry_writer;
GRANT INSERT (organization_id,operation_id,receipt) ON dbt_rotation.publication TO fmr_dbt_registry_owner;
GRANT SELECT ON dbt_rotation.publication TO fmr_dbt_registry_owner;
REVOKE EXECUTE ON FUNCTION dbt_registry.advance_generation(bigint,text,bigint,bigint,text,text) FROM fmr_dbt_registry_writer;
CREATE VIEW dbt_rotation.publication_state AS
 SELECT r.organization_id,pg_catalog.jsonb_build_object(
  'organizationId',r.organization_id::text,'environment',r.environment,
  'locatorId',r.locator_id,'endpointId',r.endpoint_id,'generation',r.credential_generation::text,
  'reference',r.secret_reference,'status',r.status) AS binding,p.receipt
 FROM dbt_registry.tenant_registry r LEFT JOIN dbt_rotation.publication p USING(organization_id);
REVOKE ALL ON dbt_rotation.publication_state FROM PUBLIC;
GRANT SELECT ON dbt_rotation.publication_state TO fmr_dbt_registry_writer;

CREATE FUNCTION dbt_rotation.publish_primary(p_receipt jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $publish$
DECLARE expected jsonb;
BEGIN
 -- Exact synthetic scope; no arbitrary tenant or credential binding.
 IF p_receipt IS NULL OR pg_catalog.jsonb_typeof(p_receipt)<>'object' THEN RETURN false; END IF;
 IF p_receipt->>'operationId' NOT IN ('20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002')
    OR p_receipt->>'workerId' NOT IN ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002')
 THEN RETURN false; END IF;
 IF (p_receipt->>'operationId'='20000000-0000-4000-8000-000000000001' AND p_receipt->>'workerId'<>'10000000-0000-4000-8000-000000000002')
 OR (p_receipt->>'operationId'='20000000-0000-4000-8000-000000000002' AND p_receipt->>'workerId'<>'10000000-0000-4000-8000-000000000001')
 THEN RETURN false; END IF;
 expected:=pg_catalog.jsonb_build_object(
 'organizationId','1','environment','test','operationId',p_receipt->>'operationId',
 'workerId',p_receipt->>'workerId','fence','2','locatorId','locator-a','endpointId','endpoint-a',
 'database','fmr_dbt_a_test','previousGeneration','12','nextGeneration','13',
 'previousReference','fixture-a-12','nextReference','fixture-a-13',
 'previousLogin','fmr_dbt_a','nextLogin','fmr_dbt_a_replacement',
 'approvalReference','synthetic-approval','policyVersion','policy-1','phase','witness_committed');
 IF p_receipt IS DISTINCT FROM expected OR p_receipt->>'operationId' IS NULL OR p_receipt->>'workerId' IS NULL THEN RETURN false; END IF;
 UPDATE dbt_registry.tenant_registry SET credential_generation=13,secret_reference='fixture-a-13'
 WHERE organization_id=1 AND environment='test' AND status='ready' AND locator_id='locator-a'
 AND endpoint_id='endpoint-a' AND credential_generation=12 AND secret_reference='fixture-a-12';
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO dbt_rotation.publication(organization_id,operation_id,receipt)
 VALUES(1,(p_receipt->>'operationId')::uuid,p_receipt);
 RETURN true;
END;
$publish$;
ALTER FUNCTION dbt_rotation.publish_primary(jsonb) OWNER TO fmr_dbt_registry_owner;
REVOKE ALL ON FUNCTION dbt_rotation.publish_primary(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dbt_rotation.publish_primary(jsonb) TO fmr_dbt_registry_writer;
COMMIT;
