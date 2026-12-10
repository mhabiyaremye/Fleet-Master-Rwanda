-- Disposable CI only: fixed synthetic identity, never a live credential.
-- Invoked after all original DBT isolation and physical recovery tests.
\set ON_ERROR_STOP on
\connect fmr_dbt_a_test
BEGIN;
SET LOCAL password_encryption = 'scram-sha-256';
CREATE ROLE fmr_dbt_a_replacement LOGIN PASSWORD 'ci_only_dbt_a_replacement_password'
 NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 1;
GRANT CONNECT ON DATABASE fmr_dbt_a_test TO fmr_dbt_a_replacement;
GRANT USAGE ON SCHEMA dbt_fixture TO fmr_dbt_a_replacement;
GRANT SELECT ON dbt_fixture.identity_marker,dbt_fixture.memberships TO fmr_dbt_a_replacement;
GRANT SELECT,INSERT,UPDATE,DELETE ON dbt_fixture.probes TO fmr_dbt_a_replacement;
GRANT EXECUTE ON FUNCTION dbt_fixture.lock_membership(bigint) TO fmr_dbt_a_replacement;
CREATE POLICY replacement_tenant_scope ON dbt_fixture.probes TO fmr_dbt_a_replacement
 USING (organization_id::text = NULLIF(current_setting('fmr.organization_id',true),''))
 WITH CHECK (organization_id::text = NULLIF(current_setting('fmr.organization_id',true),''));
COMMIT;
