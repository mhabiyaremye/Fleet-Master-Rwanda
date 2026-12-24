-- C5.1: private point-in-time assurance predicate for disposable CI only.
-- No runtime role, route, login credential or production migration.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR to_regclass('fmr_mfa.preauth_session_assurance') IS NULL
 THEN RAISE EXCEPTION 'Disposable assurance candidate only'; END IF;
END $guard$;
CREATE ROLE fleet_master_preauth_assurance_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_preauth_assurance_ci NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA public,fmr_mfa TO fleet_master_preauth_assurance_owner;
GRANT USAGE ON SCHEMA fmr_mfa TO fleet_master_preauth_assurance_ci;
GRANT SELECT(id,email,status) ON public.users TO fleet_master_preauth_assurance_owner;
GRANT SELECT(user_id,organization_id,membership_id,role,status,employee_id)
 ON public.organization_memberships TO fleet_master_preauth_assurance_owner;
GRANT SELECT(organization_id,status) ON public.organizations TO fleet_master_preauth_assurance_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,
 created_at,last_activity_at,expires_at,revoked_at) ON public.user_sessions TO fleet_master_preauth_assurance_owner;
GRANT SELECT(operation_id,claim_digest,session_id,session_version,session_digest,verified_counter,completed_at)
 ON fmr_mfa.preauth_completion_receipt TO fleet_master_preauth_assurance_owner;
GRANT SELECT(operation_id,user_id,organization_id,membership_id,role,credential_id,key_digest,generations,verified_at)
 ON fmr_mfa.preauth_session_assurance TO fleet_master_preauth_assurance_owner;
GRANT SELECT(operation_id,claim_digest,user_id,organization_id,membership_id,role,credential_id,key_digest,
 generations,created_at,claimed_at,consumed_at,expires_at) ON fmr_mfa.preauth_operation TO fleet_master_preauth_assurance_owner;
GRANT SELECT(user_id,credential_id,public_key,sign_count,disabled) ON fmr_mfa.credential TO fleet_master_preauth_assurance_owner;
GRANT SELECT(scope,subject_id,generation) ON fmr_mfa.security_generation TO fleet_master_preauth_assurance_owner;

-- Only boolean evidence is returned. Unlike C4 reconciliation this predicate
-- validates an existing session for its full idle/absolute lifetime; a later
-- benign assertion counter increment must not invalidate prior live assurance.
-- This independent snapshot is NOT a transaction authorization grant. C5 must
-- still implement locked rechecks with the business transaction and every
-- consumer before any candidate activation.
CREATE FUNCTION fmr_mfa.check_session_assurance(
 p_sid uuid,p_version uuid,p_digest bytea,p_uid integer,p_org bigint,p_member bigint,p_role text)
 RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 WITH tick AS MATERIALIZED(SELECT clock_timestamp() AS t)
 SELECT CASE WHEN current_database()='fleet_master_assignment_test'
 AND session_user IN ('fleet_master_preauth_assurance_ci','fleet_master_c5_runtime_ci','fleet_master_c5_invitation_ci','fleet_master_c5_membership_ci')
 AND p_sid IS NOT NULL AND p_version IS NOT NULL AND p_digest IS NOT NULL AND octet_length(p_digest)=32
 AND p_uid>0 AND p_org>0 AND p_member>0 AND p_role IN ('admin','Fleet Manager','Finance Manager')
 THEN EXISTS(
 SELECT 1 FROM fmr_mfa.preauth_completion_receipt r
 JOIN fmr_mfa.preauth_session_assurance a ON a.operation_id=r.operation_id
 JOIN fmr_mfa.preauth_operation g ON g.operation_id=r.operation_id AND g.claim_digest=r.claim_digest
 JOIN public.user_sessions s ON s.id=r.session_id
 JOIN public.users u ON u.id=g.user_id
 JOIN public.organization_memberships m ON m.membership_id=g.membership_id AND m.organization_id=g.organization_id AND m.user_id=g.user_id
 JOIN public.organizations o ON o.organization_id=g.organization_id
 JOIN fmr_mfa.credential k ON k.user_id=g.user_id
 CROSS JOIN tick
 WHERE r.session_id=p_sid AND r.session_version=p_version AND r.session_digest=p_digest
 AND s.session_version=r.session_version AND s.token_digest=r.session_digest AND s.credential_kind='opaque_v1'
 AND s.user_id=p_uid AND s.organization_id=p_org AND s.membership_id=p_member
 AND g.user_id=s.user_id AND g.organization_id=s.organization_id AND g.membership_id=s.membership_id
 AND g.role=p_role AND a.role=g.role AND a.user_id=g.user_id
 AND a.organization_id=g.organization_id AND a.membership_id=g.membership_id
 AND g.created_at<=g.claimed_at AND g.claimed_at<=g.consumed_at
 AND g.consumed_at=r.completed_at AND g.consumed_at<g.expires_at
 AND a.verified_at=r.completed_at AND s.created_at=r.completed_at
 AND s.revoked_at IS NULL AND s.created_at<=s.last_activity_at AND s.last_activity_at<=tick.t
 AND s.expires_at=s.created_at+interval '8 hours' AND s.expires_at>tick.t
 AND s.last_activity_at>tick.t-interval '10 minutes'
 AND u.status='approved' AND lower(btrim(u.email)) LIKE '%@example.invalid'
 AND m.status='approved' AND m.role=p_role AND length(btrim(m.employee_id))>0 AND o.status='active'
 AND a.credential_id=g.credential_id AND a.key_digest=g.key_digest
 AND NOT k.disabled AND k.credential_id=a.credential_id AND sha256(k.public_key)=a.key_digest
 AND k.sign_count>=r.verified_counter AND a.generations=g.generations
 AND a.generations=ARRAY[
  coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='account' AND subject_id=g.user_id),0),
  coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='membership' AND subject_id=g.membership_id),0),
  coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='organization' AND subject_id=g.organization_id),0),
  coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='credential' AND subject_id=g.user_id),0)
 ])
 ELSE false END;
$fn$;
ALTER FUNCTION fmr_mfa.check_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)
 OWNER TO fleet_master_preauth_assurance_owner;
REVOKE ALL ON FUNCTION fmr_mfa.check_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.check_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)
 TO fleet_master_preauth_assurance_ci;
DO $audit$
DECLARE e oid; o oid; f oid; rel record; ns record;
BEGIN
 SELECT oid INTO STRICT e FROM pg_roles WHERE rolname='fleet_master_preauth_assurance_ci';
 SELECT oid INTO STRICT o FROM pg_roles WHERE rolname='fleet_master_preauth_assurance_owner';
 f:='fmr_mfa.check_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)'::regprocedure;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE oid IN(e,o) AND
 (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member IN(e,o) OR roleid IN(e,o))
 OR has_database_privilege(e,current_database(),'CREATE') OR has_database_privilege(o,current_database(),'CREATE')
 THEN RAISE EXCEPTION 'Unsafe assurance roles'; END IF;
 FOR ns IN SELECT oid FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname<>'information_schema' LOOP
  IF has_schema_privilege(e,ns.oid,'CREATE') OR has_schema_privilege(o,ns.oid,'CREATE')
  THEN RAISE EXCEPTION 'Unexpected assurance schema CREATE'; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=f AND proowner=o AND prosecdef
 AND coalesce(proconfig @> ARRAY['search_path=pg_catalog, pg_temp'],false))
 OR NOT has_function_privilege(e,f,'EXECUTE')
 OR EXISTS(SELECT 1 FROM pg_roles WHERE oid NOT IN(e,o) AND NOT rolsuper AND has_function_privilege(oid,f,'EXECUTE'))
 OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE p.oid<>f AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
 AND has_schema_privilege(e,n.oid,'USAGE') AND has_function_privilege(e,p.oid,'EXECUTE'))
 THEN RAISE EXCEPTION 'Unexpected assurance routine capability'; END IF;
 FOR rel IN SELECT c.oid,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema' LOOP
  IF rel.relkind='S' THEN
   IF has_sequence_privilege(e,rel.oid,'USAGE,SELECT,UPDATE')
   OR has_sequence_privilege(o,rel.oid,'USAGE,SELECT,UPDATE')
   THEN RAISE EXCEPTION 'Unexpected assurance sequence privilege'; END IF;
  ELSIF rel.relkind IN('r','p','v','m','f') THEN
   IF has_table_privilege(e,rel.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege(e,rel.oid,'SELECT,INSERT,UPDATE,REFERENCES')
   OR has_table_privilege(o,rel.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege(o,rel.oid,'INSERT,UPDATE,REFERENCES')
   THEN RAISE EXCEPTION 'Unexpected assurance relation privilege'; END IF;
  END IF;
 END LOOP;
END $audit$;
COMMIT;
\echo ADM06D2C5_PRIVATE_ASSURANCE_PREDICATE_VERIFIED
