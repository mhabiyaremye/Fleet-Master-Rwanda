-- Synthetic control-plane registry contract; disposable CI only.
-- Not an application migration or a production provisioning script.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA dbt_registry;
REVOKE ALL ON SCHEMA dbt_registry FROM PUBLIC;
CREATE TABLE dbt_registry.tenant_registry (
  organization_id bigint PRIMARY KEY CHECK (organization_id > 0),
  environment text NOT NULL CHECK (environment = 'test'),
  locator_id text NOT NULL UNIQUE CHECK (locator_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  endpoint_id text NOT NULL CHECK (endpoint_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  credential_generation bigint NOT NULL CHECK (credential_generation > 0),
  secret_reference text NOT NULL CHECK (secret_reference ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  status text NOT NULL CHECK (status IN ('ready','suspended'))
);
INSERT INTO dbt_registry.tenant_registry VALUES
 (1,'test','locator-a','endpoint-a',9,'fixture-a-9','ready'),
 (2,'test','locator-b','endpoint-b',99,'fixture-b-99','ready'),
 (3,'test','locator-c','endpoint-c',9223372036854775807,'fixture-c-max','ready'),
 (4,'test','locator-d','endpoint-d',1,'fixture-d-1','suspended');
REVOKE ALL ON dbt_registry.tenant_registry FROM PUBLIC;
GRANT USAGE ON SCHEMA dbt_registry TO fmr_dbt_registry_reader, fmr_dbt_registry_writer, fmr_dbt_registry_owner;
GRANT SELECT ON dbt_registry.tenant_registry TO fmr_dbt_registry_reader, fmr_dbt_registry_owner;
GRANT UPDATE (credential_generation,endpoint_id,secret_reference) ON dbt_registry.tenant_registry TO fmr_dbt_registry_owner;

-- Single bounded, atomic compare-and-set operation. No dynamic SQL, no raw
-- credentials, no locator/organization/environment/status change. Exactly
-- one successor generation is allowed; the bigint maximum cannot wrap.
CREATE FUNCTION dbt_registry.advance_generation(
 p_org bigint, p_locator text, p_expected bigint, p_next bigint,
 p_endpoint text, p_reference text
) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $advance$
 WITH advanced AS (
   UPDATE dbt_registry.tenant_registry AS r
   SET credential_generation=p_next, endpoint_id=p_endpoint, secret_reference=p_reference
   WHERE r.organization_id=p_org AND r.environment='test' AND r.status='ready'
     AND r.locator_id=p_locator AND r.credential_generation=p_expected
     AND p_expected>0 AND p_next::numeric=p_expected::numeric+1
     AND p_endpoint ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'
     AND p_reference ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'
   RETURNING 1
 )
 SELECT EXISTS (SELECT 1 FROM advanced);
$advance$;
ALTER FUNCTION dbt_registry.advance_generation(bigint,text,bigint,bigint,text,text) OWNER TO fmr_dbt_registry_owner;
REVOKE ALL ON FUNCTION dbt_registry.advance_generation(bigint,text,bigint,bigint,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dbt_registry.advance_generation(bigint,text,bigint,bigint,text,text) TO fmr_dbt_registry_writer;
