-- Disposable database finalizer candidate. No login assignment, HTTP route,
-- raw credential delivery, runtime grant or production migration.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR to_regclass('fmr_mfa.preauth_completion_receipt') IS NULL
 THEN RAISE EXCEPTION 'Disposable finalizer only'; END IF;
END $guard$;
CREATE ROLE fleet_master_preauth_final_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_preauth_final_ci NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA fmr_mfa TO fleet_master_preauth_final_owner,fleet_master_preauth_final_ci;
GRANT USAGE ON SCHEMA public TO fleet_master_preauth_final_owner;
ALTER TABLE fmr_mfa.preauth_operation ADD COLUMN consumed_at timestamptz,
 ADD CONSTRAINT preauth_consumed_after_claim CHECK(consumed_at IS NULL OR
 (claimed_at IS NOT NULL AND consumed_at>=claimed_at AND consumed_at<expires_at));
-- Rotation is bound at issuance, not chosen at assertion completion.
ALTER TABLE fmr_mfa.preauth_operation ADD COLUMN prior_session_id uuid,
 ADD COLUMN prior_session_digest bytea, ADD COLUMN prior_session_version uuid,
 ADD CONSTRAINT preauth_prior_session_shape CHECK(
 (prior_session_id IS NULL AND prior_session_digest IS NULL AND prior_session_version IS NULL)
 OR (prior_session_id IS NOT NULL AND prior_session_digest IS NOT NULL
 AND octet_length(prior_session_digest)=32 AND prior_session_version IS NOT NULL));
-- Only the trusted disposable issuer can bind a prior session. Reuse the
-- existing password-checked issuance in this same transaction. No generic
-- runtime role receives privileges and no raw session credential is stored.
CREATE FUNCTION fmr_mfa.issue_rotation_preauth(
 p_uid integer,p_org bigint,p_account_generation bigint,p_verified_hash text,p_id uuid,
 p_token bytea,p_challenge bytea,p_snapshot_at timestamptz,p_prior_digest bytea,p_prior_version uuid)
 RETURNS TABLE(credential_id bytea) LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE issued record; prior_id uuid; tick timestamptz;
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'fleet_master_preauth_issuer_ci'
 OR p_prior_digest IS NULL OR octet_length(p_prior_digest)<>32 OR p_prior_version IS NULL THEN RETURN; END IF;
 -- A rejected prior-session binding rolls back the issue within a subtransaction.
 BEGIN
  SELECT x.credential_id INTO issued FROM fmr_mfa.issue_preauth(p_uid,p_org,p_account_generation,p_verified_hash,p_id,p_token,p_challenge,p_snapshot_at) x;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT s.id INTO prior_id FROM public.user_sessions s JOIN fmr_mfa.preauth_operation g
   ON g.operation_id=p_id AND s.user_id=g.user_id AND s.organization_id=g.organization_id AND s.membership_id=g.membership_id
   WHERE s.token_digest=p_prior_digest AND s.session_version=p_prior_version AND s.credential_kind='opaque_v1'
    AND s.revoked_at IS NULL FOR SHARE OF s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Prior session unavailable' USING ERRCODE='P4092'; END IF;
  tick:=clock_timestamp();
  PERFORM s.id FROM public.user_sessions s JOIN fmr_mfa.preauth_operation g ON g.operation_id=p_id
   WHERE s.id=prior_id AND s.created_at<=tick AND s.last_activity_at<=tick
   AND s.last_activity_at>tick-interval '10 minutes' AND s.expires_at>tick AND g.expires_at>tick;
  IF NOT FOUND THEN RAISE EXCEPTION 'Prior session unavailable' USING ERRCODE='P4092'; END IF;
  UPDATE fmr_mfa.preauth_operation SET prior_session_id=prior_id,prior_session_digest=p_prior_digest,
   prior_session_version=p_prior_version WHERE operation_id=p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Prior binding unavailable'; END IF;
  RETURN QUERY SELECT issued.credential_id;
 EXCEPTION WHEN SQLSTATE 'P4092' THEN RETURN;
 END;
END $fn$;
ALTER FUNCTION fmr_mfa.issue_rotation_preauth(integer,bigint,bigint,text,uuid,bytea,bytea,timestamptz,bytea,uuid) OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON FUNCTION fmr_mfa.issue_rotation_preauth(integer,bigint,bigint,text,uuid,bytea,bytea,timestamptz,bytea,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.issue_rotation_preauth(integer,bigint,bigint,text,uuid,bytea,bytea,timestamptz,bytea,uuid) TO fleet_master_preauth_issuer_ci;
CREATE TABLE fmr_mfa.preauth_session_assurance (
 operation_id uuid PRIMARY KEY REFERENCES fmr_mfa.preauth_completion_receipt(operation_id),
 user_id integer NOT NULL, organization_id bigint NOT NULL, membership_id bigint NOT NULL,
 role text NOT NULL CHECK(role IN ('admin','Fleet Manager','Finance Manager')),
 credential_id bytea NOT NULL CHECK(octet_length(credential_id) BETWEEN 16 AND 256),
 key_digest bytea NOT NULL CHECK(octet_length(key_digest)=32),
 generations bigint[] NOT NULL CHECK(cardinality(generations)=4 AND array_position(generations,NULL) IS NULL),
 verified_at timestamptz NOT NULL CHECK(isfinite(verified_at))
);
ALTER TABLE fmr_mfa.preauth_session_assurance OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON fmr_mfa.preauth_session_assurance FROM PUBLIC;
-- Only the new NOLOGIN owner receives these disposable narrow grants.
GRANT SELECT(id,email,status),UPDATE(firstname) ON public.users TO fleet_master_preauth_final_owner;
GRANT SELECT(user_id,organization_id,membership_id,role,status,employee_id),UPDATE(employee_id)
 ON public.organization_memberships TO fleet_master_preauth_final_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_preauth_final_owner;
GRANT SELECT,UPDATE(consumed_at) ON fmr_mfa.preauth_operation TO fleet_master_preauth_final_owner;
GRANT SELECT,UPDATE(sign_count) ON fmr_mfa.credential TO fleet_master_preauth_final_owner;
GRANT SELECT ON fmr_mfa.security_generation TO fleet_master_preauth_final_owner;
GRANT INSERT(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at)
 ON public.user_sessions TO fleet_master_preauth_final_owner;
GRANT INSERT ON fmr_mfa.preauth_completion_receipt,fmr_mfa.preauth_session_assurance TO fleet_master_preauth_final_owner;
-- New column-scoped rights are confined to the existing C4 NOLOGIN owner.
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at,revoked_at),
 UPDATE(revoked_at,revocation_reason) ON public.user_sessions TO fleet_master_preauth_final_owner;
-- The dedicated internal capability accepts verifier evidence, NOT an HTTP
-- body or a verification flag. It remains NOLOGIN in this checkpoint.
-- Only synthetic accounts can reach the write path in the disposable database.
CREATE FUNCTION fmr_mfa.finalize_preauth(
 p_operation uuid,p_claim bytea,p_challenge bytea,p_credential bytea,p_key_digest bytea,
 p_prior bigint,p_counter bigint,p_sid uuid,p_version uuid,p_digest bytea)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE candidate record; a record; k record; g record; previous record; live_generations bigint[]; tick timestamptz;
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'fleet_master_preauth_final_ci'
 OR p_operation IS NULL OR p_claim IS NULL OR octet_length(p_claim)<>32
 OR p_challenge IS NULL OR octet_length(p_challenge)<>32
 OR p_credential IS NULL OR octet_length(p_credential) NOT BETWEEN 16 AND 256
 OR p_key_digest IS NULL OR octet_length(p_key_digest)<>32
 OR p_prior IS NULL OR p_counter IS NULL OR p_prior<0 OR p_counter<=p_prior OR p_counter>4294967295
 OR p_sid IS NULL OR p_version IS NULL OR p_digest IS NULL OR octet_length(p_digest)<>32
 THEN RETURN false; END IF;
 SELECT user_id,organization_id,membership_id INTO candidate FROM fmr_mfa.preauth_operation
 WHERE operation_id=p_operation AND claim_digest=p_claim;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Account -> membership/organization -> credential -> claimed operation.
 PERFORM id FROM public.users WHERE id=candidate.user_id AND status='approved'
 AND lower(btrim(email)) LIKE '%@example.invalid' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT m.role INTO a FROM public.organization_memberships m JOIN public.organizations o
 ON o.organization_id=m.organization_id
 WHERE m.user_id=candidate.user_id AND m.organization_id=candidate.organization_id
 AND m.membership_id=candidate.membership_id AND m.status='approved' AND o.status='active'
 AND m.role IN ('admin','Fleet Manager','Finance Manager') AND length(btrim(m.employee_id))>0
 FOR SHARE OF m,o;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT credential_id,public_key,sign_count INTO k FROM fmr_mfa.credential
 WHERE user_id=candidate.user_id AND NOT disabled FOR UPDATE;
 IF NOT FOUND OR k.credential_id IS DISTINCT FROM p_credential
 OR sha256(k.public_key) IS DISTINCT FROM p_key_digest OR k.sign_count IS DISTINCT FROM p_prior
 THEN RETURN false; END IF;
 SELECT * INTO g FROM fmr_mfa.preauth_operation
 WHERE operation_id=p_operation AND claim_digest=p_claim AND challenge_digest=p_challenge
 AND user_id=candidate.user_id AND organization_id=candidate.organization_id
 AND membership_id=candidate.membership_id AND role=a.role
 AND credential_id=p_credential AND key_digest=p_key_digest FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 -- The prior session, if bound, is locked last. Exact same membership only.
 IF g.prior_session_id IS NOT NULL THEN
  SELECT id,created_at,last_activity_at,expires_at,revoked_at INTO previous FROM public.user_sessions
  WHERE id=g.prior_session_id AND token_digest=g.prior_session_digest AND session_version=g.prior_session_version
  AND user_id=g.user_id AND organization_id=g.organization_id AND membership_id=g.membership_id
  AND credential_kind='opaque_v1' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 SELECT ARRAY[
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='account' AND subject_id=g.user_id),0),
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='membership' AND subject_id=g.membership_id),0),
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='organization' AND subject_id=g.organization_id),0),
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='credential' AND subject_id=g.user_id),0)
 ] INTO live_generations;
 tick:=clock_timestamp();
 IF g.claimed_at IS NULL OR g.claimed_at>tick OR g.created_at>tick OR g.expires_at<=tick
 OR g.consumed_at IS NOT NULL OR g.generations IS DISTINCT FROM live_generations THEN RETURN false; END IF;
 IF g.prior_session_id IS NOT NULL THEN
  IF previous.revoked_at IS NOT NULL OR previous.created_at>tick OR previous.last_activity_at>tick
   OR previous.last_activity_at<=tick-interval '10 minutes' OR previous.expires_at<=tick THEN RETURN false; END IF;
  UPDATE public.user_sessions SET revoked_at=tick,revocation_reason='session_rotated'
   WHERE id=g.prior_session_id AND token_digest=g.prior_session_digest AND session_version=g.prior_session_version
   AND user_id=g.user_id AND organization_id=g.organization_id AND membership_id=g.membership_id
   AND credential_kind='opaque_v1' AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Prior session changed'; END IF;
 END IF;
 -- Optional prior revocation and all five finalization writes share this transaction.
 -- No exception is swallowed after a write; any SQL failure aborts the work.
 UPDATE fmr_mfa.credential SET sign_count=p_counter WHERE user_id=g.user_id AND sign_count=p_prior;
 IF NOT FOUND THEN RAISE EXCEPTION 'Finalizer counter changed'; END IF;
 UPDATE fmr_mfa.preauth_operation SET consumed_at=tick WHERE operation_id=p_operation AND consumed_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Finalizer claim changed'; END IF;
 INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at)
 VALUES(p_sid,g.user_id,g.organization_id,g.membership_id,'opaque_v1',p_digest,p_version,tick,tick,tick+interval '8 hours');
 INSERT INTO fmr_mfa.preauth_completion_receipt(operation_id,claim_digest,session_id,session_version,session_digest,verified_counter,completed_at)
 VALUES(p_operation,p_claim,p_sid,p_version,p_digest,p_counter,tick);
 INSERT INTO fmr_mfa.preauth_session_assurance(operation_id,user_id,organization_id,membership_id,role,credential_id,key_digest,generations,verified_at)
 VALUES(p_operation,g.user_id,g.organization_id,g.membership_id,g.role,p_credential,p_key_digest,live_generations,tick);
 RETURN true;
END $fn$;
ALTER FUNCTION fmr_mfa.finalize_preauth(uuid,bytea,bytea,bytea,bytea,bigint,bigint,uuid,uuid,bytea) OWNER TO fleet_master_preauth_final_owner;
REVOKE ALL ON FUNCTION fmr_mfa.finalize_preauth(uuid,bytea,bytea,bytea,bytea,bigint,bigint,uuid,uuid,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.finalize_preauth(uuid,bytea,bytea,bytea,bytea,bigint,bigint,uuid,uuid,bytea) TO fleet_master_preauth_final_ci;
DO $audit$
DECLARE e oid; owner_oid oid; routine oid; r record;
BEGIN
 SELECT oid INTO STRICT e FROM pg_roles WHERE rolname='fleet_master_preauth_final_ci';
 SELECT oid INTO STRICT owner_oid FROM pg_roles WHERE rolname='fleet_master_preauth_final_owner';
 routine:='fmr_mfa.finalize_preauth(uuid,bytea,bytea,bytea,bytea,bigint,bigint,uuid,uuid,bytea)'::regprocedure;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE oid IN(e,owner_oid) AND
 (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member IN(e,owner_oid))
 OR has_schema_privilege(e,'public','CREATE') OR has_schema_privilege(e,'fmr_mfa','CREATE')
 OR has_database_privilege(e,current_database(),'CREATE')
 THEN RAISE EXCEPTION 'Unexpected finalizer role capability'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc WHERE oid=routine AND
 (NOT prosecdef OR proowner<>owner_oid OR NOT coalesce(proconfig @> ARRAY['search_path=pg_catalog, pg_temp'],false)))
 OR NOT has_function_privilege(e,routine,'EXECUTE')
 OR EXISTS(SELECT 1 FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 WHERE p.oid=routine AND a.grantee NOT IN(e,owner_oid))
 THEN RAISE EXCEPTION 'Unexpected finalizer routine privilege'; END IF;
 FOR r IN SELECT c.oid,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN('public','fmr_mfa') AND c.relkind IN('r','p','v','m','f')
 LOOP
  IF has_table_privilege(e,r.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  OR has_any_column_privilege(e,r.oid,'SELECT,INSERT,UPDATE,REFERENCES')
  THEN RAISE EXCEPTION 'Direct finalizer relation access: %',r.relname; END IF;
 END LOOP;
END $audit$;
COMMIT;
\echo ADM06D2C4_FINALIZER_CAPABILITY_VERIFIED
