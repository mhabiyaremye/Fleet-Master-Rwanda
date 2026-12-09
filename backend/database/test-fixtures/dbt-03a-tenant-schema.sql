-- Included only by the disposable DBT-03A provisioner.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE USAGE ON TYPES FROM PUBLIC;
-- Synthetic sentinel: test actual read denial, not only CREATE denial.
CREATE TABLE public.dbt_public_sentinel (value text NOT NULL);
INSERT INTO public.dbt_public_sentinel VALUES ('synthetic-public-schema-sentinel');
REVOKE ALL ON public.dbt_public_sentinel FROM PUBLIC;
CREATE SCHEMA dbt_fixture;
REVOKE ALL ON SCHEMA dbt_fixture FROM PUBLIC;
GRANT USAGE ON SCHEMA dbt_fixture TO :"runtime";

CREATE TABLE dbt_fixture.identity_marker (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  environment text NOT NULL CHECK (environment = 'test'),
  organization_id bigint NOT NULL CHECK (organization_id = :tenant_id),
  locator_id text NOT NULL,
  endpoint_id text NOT NULL,
  schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version=1),
  organization_status text NOT NULL DEFAULT 'active' CHECK (organization_status IN ('active','suspended'))
);
INSERT INTO dbt_fixture.identity_marker(environment,organization_id,locator_id,endpoint_id)
VALUES ('test',:tenant_id,:'locator',:'endpoint');

CREATE TABLE dbt_fixture.memberships (
  membership_id bigint PRIMARY KEY,
  organization_id bigint NOT NULL CHECK (organization_id = :tenant_id),
  user_id integer NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','Driver')),
  status text NOT NULL CHECK (status IN ('approved','deactivated')),
  version bigint NOT NULL CHECK (version > 0)
);
INSERT INTO dbt_fixture.memberships VALUES (7,:tenant_id,3,'admin','approved',1);

CREATE TABLE dbt_fixture.probes (
  record_id bigint PRIMARY KEY,
  organization_id bigint NOT NULL CHECK (organization_id = :tenant_id),
  value text NOT NULL
);
INSERT INTO dbt_fixture.probes VALUES (1,:tenant_id,:'locator');
ALTER TABLE dbt_fixture.probes ENABLE ROW LEVEL SECURITY;
ALTER TABLE dbt_fixture.probes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON dbt_fixture.probes
  TO :"runtime"
  USING (organization_id::text = NULLIF(current_setting('fmr.organization_id',true),''))
  WITH CHECK (organization_id::text = NULLIF(current_setting('fmr.organization_id',true),''));

REVOKE ALL ON ALL TABLES IN SCHEMA dbt_fixture FROM PUBLIC;
GRANT SELECT ON dbt_fixture.identity_marker, dbt_fixture.memberships TO :"runtime";
GRANT SELECT, INSERT, UPDATE, DELETE ON dbt_fixture.probes TO :"runtime";

-- Test-only local authority lock: runtime remains unable to UPDATE membership.
-- A separate nonlogin, non-superuser owner has only the privileges needed
-- for SELECT FOR SHARE; no dynamic SQL, no caller-controlled identifiers.
GRANT USAGE ON SCHEMA dbt_fixture TO :"lock_owner";
GRANT SELECT, UPDATE (membership_id) ON dbt_fixture.memberships TO :"lock_owner";
CREATE FUNCTION dbt_fixture.lock_membership(requested bigint)
RETURNS TABLE(membership_id bigint, organization_id bigint, user_id integer, role text, status text, version bigint)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $lock$
 SELECT m.membership_id,m.organization_id,m.user_id,m.role,m.status,m.version
 FROM dbt_fixture.memberships AS m
 WHERE m.membership_id=requested
 FOR SHARE OF m
$lock$;
ALTER FUNCTION dbt_fixture.lock_membership(bigint) OWNER TO :"lock_owner";
REVOKE ALL ON FUNCTION dbt_fixture.lock_membership(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dbt_fixture.lock_membership(bigint) TO :"runtime";
