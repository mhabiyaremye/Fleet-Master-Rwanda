-- Ordered disposable CI only; called once in each exact tenant fixture.
\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE :"outcome_owner" NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE SCHEMA dbt_b09;
REVOKE ALL ON SCHEMA dbt_b09 FROM PUBLIC;
GRANT USAGE ON SCHEMA dbt_b09 TO :"runtime",:"outcome_owner";
GRANT USAGE ON SCHEMA dbt_fixture TO :"outcome_owner";
GRANT SELECT ON dbt_fixture.identity_marker TO :"outcome_owner";
GRANT EXECUTE ON FUNCTION dbt_fixture.lock_membership(bigint) TO :"outcome_owner";
-- A second approved actor and a deactivated actor exist only for this drill.
INSERT INTO dbt_fixture.memberships VALUES (8,:tenant_id,4,'admin','approved',1),(9,:tenant_id,5,'admin','deactivated',1);
CREATE TABLE dbt_b09.counter (
 organization_id bigint PRIMARY KEY CHECK(organization_id=:tenant_id),
 total bigint NOT NULL CHECK(total>=0)
);
INSERT INTO dbt_b09.counter VALUES (:tenant_id,0);
CREATE TABLE dbt_b09.outcome (
 organization_id bigint NOT NULL CHECK(organization_id=:tenant_id),
 operation_id uuid NOT NULL,
 membership_id bigint NOT NULL,
 user_id integer NOT NULL,
 membership_version bigint NOT NULL,
 delta integer NOT NULL CHECK(delta BETWEEN 1 AND 10),
 result bigint NOT NULL CHECK(result>=0),
 PRIMARY KEY(organization_id,operation_id)
);
REVOKE ALL ON ALL TABLES IN SCHEMA dbt_b09 FROM PUBLIC;
GRANT SELECT ON dbt_b09.counter,dbt_b09.outcome TO :"outcome_owner";
GRANT UPDATE(total) ON dbt_b09.counter TO :"outcome_owner";
GRANT INSERT ON dbt_b09.outcome TO :"outcome_owner";
GRANT UPDATE(result) ON dbt_b09.outcome TO :"outcome_owner";
ALTER TABLE dbt_b09.counter ENABLE ROW LEVEL SECURITY;
ALTER TABLE dbt_b09.counter FORCE ROW LEVEL SECURITY;
ALTER TABLE dbt_b09.outcome ENABLE ROW LEVEL SECURITY;
ALTER TABLE dbt_b09.outcome FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_scope ON dbt_b09.counter TO :"outcome_owner"
 USING(organization_id::text=NULLIF(current_setting('fmr.organization_id',true),''))
 WITH CHECK(organization_id::text=NULLIF(current_setting('fmr.organization_id',true),''));
CREATE POLICY owner_scope ON dbt_b09.outcome TO :"outcome_owner"
 USING(organization_id::text=NULLIF(current_setting('fmr.organization_id',true),''))
 WITH CHECK(organization_id::text=NULLIF(current_setting('fmr.organization_id',true),''));

-- The session scope is supplied by trusted server code after global authority
-- admission; a compromised runtime credential can choose GUCs. This fixture
-- does not establish end-user identity independently of the trusted server.
CREATE FUNCTION dbt_b09.authorize(p_org bigint,p_member bigint,p_user integer,p_version bigint)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $auth$
DECLARE expected_login text;
BEGIN
 expected_login:=CASE p_org WHEN 1 THEN 'fmr_dbt_a_replacement' WHEN 2 THEN 'fmr_dbt_b' END;
 IF expected_login IS NULL OR session_user::text IS DISTINCT FROM expected_login
 OR current_database()::text IS DISTINCT FROM (CASE p_org WHEN 1 THEN 'fmr_dbt_a_test' WHEN 2 THEN 'fmr_dbt_b_test' END)
 OR NULLIF(current_setting('fmr.organization_id',true),'') IS DISTINCT FROM p_org::text
 OR NULLIF(current_setting('fmr.membership_id',true),'') IS DISTINCT FROM p_member::text
 OR NOT EXISTS(SELECT 1 FROM dbt_fixture.identity_marker m WHERE m.environment='test' AND m.organization_id=p_org AND m.organization_status='active' AND m.schema_version=1)
 OR NOT EXISTS(SELECT 1 FROM dbt_fixture.lock_membership(p_member) m WHERE m.organization_id=p_org AND m.user_id=p_user AND m.version=p_version AND m.status='approved' AND m.role='admin')
 THEN RAISE EXCEPTION 'operation unavailable or unauthorized' USING ERRCODE='42501'; END IF;
END;
$auth$;

CREATE FUNCTION dbt_b09.apply_operation(p_org bigint,p_op uuid,p_member bigint,p_user integer,p_version bigint,p_delta integer)
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $apply$
DECLARE existing dbt_b09.outcome%ROWTYPE; total_after bigint;
BEGIN
 PERFORM dbt_b09.authorize(p_org,p_member,p_user,p_version);
 IF p_op IS NULL OR p_delta IS NULL OR p_delta NOT BETWEEN 1 AND 10
 THEN RAISE EXCEPTION 'operation unavailable or unauthorized' USING ERRCODE='42501'; END IF;
 -- Unique reservation serializes concurrent duplicate requests. At READ
 -- COMMITTED the next statement observes the committed winner after waiting.
 INSERT INTO dbt_b09.outcome(organization_id,operation_id,membership_id,user_id,membership_version,delta,result)
 VALUES(p_org,p_op,p_member,p_user,p_version,p_delta,0) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
  SELECT * INTO existing FROM dbt_b09.outcome WHERE organization_id=p_org AND operation_id=p_op;
  IF NOT FOUND OR existing.membership_id IS DISTINCT FROM p_member OR existing.user_id IS DISTINCT FROM p_user
   OR existing.membership_version IS DISTINCT FROM p_version
   OR existing.delta IS DISTINCT FROM p_delta
  THEN RAISE EXCEPTION 'operation unavailable or unauthorized' USING ERRCODE='42501'; END IF;
  IF existing.result<=0 THEN RAISE EXCEPTION 'invalid durable outcome'; END IF;
  RETURN existing.result;
 END IF;
 UPDATE dbt_b09.counter SET total=total+p_delta WHERE organization_id=p_org RETURNING total INTO total_after;
 IF NOT FOUND THEN RAISE EXCEPTION 'missing business counter'; END IF;
 UPDATE dbt_b09.outcome SET result=total_after WHERE organization_id=p_org AND operation_id=p_op;
 IF NOT FOUND THEN RAISE EXCEPTION 'missing durable outcome'; END IF;
 RETURN total_after;
END;
$apply$;

CREATE FUNCTION dbt_b09.lookup_operation(p_org bigint,p_op uuid,p_member bigint,p_user integer,p_version bigint,p_delta integer)
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $lookup$
DECLARE existing dbt_b09.outcome%ROWTYPE;
BEGIN
 PERFORM dbt_b09.authorize(p_org,p_member,p_user,p_version);
 IF p_op IS NULL OR p_delta IS NULL OR p_delta NOT BETWEEN 1 AND 10
 THEN RAISE EXCEPTION 'operation unavailable or unauthorized' USING ERRCODE='42501'; END IF;
 SELECT * INTO existing FROM dbt_b09.outcome WHERE organization_id=p_org AND operation_id=p_op;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF existing.membership_id IS DISTINCT FROM p_member OR existing.user_id IS DISTINCT FROM p_user
 OR existing.membership_version IS DISTINCT FROM p_version OR existing.delta IS DISTINCT FROM p_delta
 THEN RAISE EXCEPTION 'operation unavailable or unauthorized' USING ERRCODE='42501'; END IF;
 IF existing.result<=0 THEN RAISE EXCEPTION 'invalid durable outcome'; END IF;
 RETURN existing.result;
END;
$lookup$;
ALTER FUNCTION dbt_b09.authorize(bigint,bigint,integer,bigint) OWNER TO :"outcome_owner";
ALTER FUNCTION dbt_b09.apply_operation(bigint,uuid,bigint,integer,bigint,integer) OWNER TO :"outcome_owner";
ALTER FUNCTION dbt_b09.lookup_operation(bigint,uuid,bigint,integer,bigint,integer) OWNER TO :"outcome_owner";
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA dbt_b09 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dbt_b09.apply_operation(bigint,uuid,bigint,integer,bigint,integer),dbt_b09.lookup_operation(bigint,uuid,bigint,integer,bigint,integer) TO :"runtime";
COMMIT;
