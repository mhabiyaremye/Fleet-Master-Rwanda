-- Disposable-only reconciliation capability. No production roles, routes or grants.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR to_regclass('fmr_mfa.preauth_session_assurance') IS NULL
 THEN RAISE EXCEPTION 'Disposable reconciliation only'; END IF;
END $guard$;
CREATE ROLE fleet_master_preauth_recon_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_preauth_recon_ci NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA public,fmr_mfa TO fleet_master_preauth_recon_owner;
GRANT USAGE ON SCHEMA fmr_mfa TO fleet_master_preauth_recon_ci;
GRANT SELECT(id,email,status) ON public.users TO fleet_master_preauth_recon_owner;
GRANT SELECT(user_id,organization_id,membership_id,role,status,employee_id)
 ON public.organization_memberships TO fleet_master_preauth_recon_owner;
GRANT SELECT(organization_id,status) ON public.organizations TO fleet_master_preauth_recon_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at,revoked_at,revocation_reason)
 ON public.user_sessions TO fleet_master_preauth_recon_owner;
GRANT SELECT ON fmr_mfa.preauth_operation,fmr_mfa.credential,fmr_mfa.security_generation,
 fmr_mfa.preauth_completion_receipt,fmr_mfa.preauth_session_assurance TO fleet_master_preauth_recon_owner;
-- One statement, one MVCC snapshot. A positive result is an exact point-in-time
-- witness only, not business authorization; future C5 must revalidate consumers.
CREATE FUNCTION fmr_mfa.reconcile_preauth(
 p_operation uuid,p_claim bytea,p_challenge bytea,p_credential bytea,p_key_digest bytea,
 p_prior bigint,p_counter bigint,p_sid uuid,p_version uuid,p_digest bytea)
 RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 WITH tick AS MATERIALIZED(SELECT clock_timestamp() AS t)
 SELECT current_database()='fleet_master_assignment_test'
 AND session_user='fleet_master_preauth_recon_ci'
 AND current_setting('transaction_read_only')='on'
 AND EXISTS(
 SELECT 1 FROM fmr_mfa.preauth_completion_receipt r
 JOIN fmr_mfa.preauth_operation g ON g.operation_id=r.operation_id AND g.claim_digest=r.claim_digest
 JOIN fmr_mfa.preauth_session_assurance a ON a.operation_id=r.operation_id
 JOIN public.user_sessions s ON s.id=r.session_id
 JOIN public.users u ON u.id=g.user_id
 JOIN public.organization_memberships m ON m.membership_id=g.membership_id AND m.user_id=g.user_id AND m.organization_id=g.organization_id
 JOIN public.organizations o ON o.organization_id=g.organization_id
 JOIN fmr_mfa.credential k ON k.user_id=g.user_id CROSS JOIN tick
 WHERE r.operation_id=p_operation AND r.claim_digest=p_claim AND g.challenge_digest=p_challenge
 AND r.session_id=p_sid AND r.session_version=p_version AND r.session_digest=p_digest
 AND p_prior>=0 AND p_counter>p_prior AND r.verified_counter=p_counter
 AND r.completed_at<=tick.t AND r.completed_at>tick.t-interval '2 minutes'
 AND g.created_at<=g.claimed_at AND g.claimed_at<=g.consumed_at
 AND g.consumed_at=r.completed_at AND g.consumed_at<g.expires_at
 AND g.credential_id=p_credential AND g.key_digest=p_key_digest
 AND s.user_id=g.user_id AND s.organization_id=g.organization_id AND s.membership_id=g.membership_id
 AND s.session_version=r.session_version AND s.token_digest=r.session_digest
 AND s.credential_kind='opaque_v1' AND s.revoked_at IS NULL
 AND s.created_at=r.completed_at AND s.last_activity_at<=tick.t AND s.last_activity_at>tick.t-interval '10 minutes'
 AND s.expires_at=s.created_at+interval '8 hours' AND s.expires_at>tick.t
 AND u.status='approved' AND lower(btrim(u.email)) LIKE '%@example.invalid'
 AND m.status='approved' AND m.role=g.role AND length(btrim(m.employee_id))>0 AND o.status='active'
 AND NOT k.disabled AND k.credential_id=p_credential AND sha256(k.public_key)=p_key_digest AND k.sign_count=p_counter
 AND a.user_id=g.user_id AND a.organization_id=g.organization_id AND a.membership_id=g.membership_id
 AND a.role=g.role AND a.credential_id=p_credential AND a.key_digest=p_key_digest
 AND a.verified_at=r.completed_at AND a.generations=g.generations
 AND (g.prior_session_id IS NULL OR EXISTS(
 SELECT 1 FROM public.user_sessions old WHERE old.id=g.prior_session_id
 AND old.token_digest=g.prior_session_digest AND old.session_version=g.prior_session_version
 AND old.user_id=g.user_id AND old.organization_id=g.organization_id AND old.membership_id=g.membership_id
 AND old.credential_kind='opaque_v1' AND old.revoked_at=r.completed_at AND old.revocation_reason='session_rotated'))
 AND g.generations=ARRAY[
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='account' AND subject_id=g.user_id),0),
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='membership' AND subject_id=g.membership_id),0),
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='organization' AND subject_id=g.organization_id),0),
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='credential' AND subject_id=g.user_id),0)
 ]);
$fn$;
ALTER FUNCTION fmr_mfa.reconcile_preauth(uuid,bytea,bytea,bytea,bytea,bigint,bigint,uuid,uuid,bytea) OWNER TO fleet_master_preauth_recon_owner;
REVOKE ALL ON FUNCTION fmr_mfa.reconcile_preauth(uuid,bytea,bytea,bytea,bytea,bigint,bigint,uuid,uuid,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.reconcile_preauth(uuid,bytea,bytea,bytea,bytea,bigint,bigint,uuid,uuid,bytea) TO fleet_master_preauth_recon_ci;
-- These fixed credentials are disposable CI fixture values, never application secrets.
ALTER ROLE fleet_master_preauth_final_ci LOGIN PASSWORD 'ci_only_preauth_final';
ALTER ROLE fleet_master_preauth_recon_ci LOGIN PASSWORD 'ci_only_preauth_recon';
GRANT CONNECT ON DATABASE fleet_master_assignment_test TO fleet_master_preauth_final_ci,fleet_master_preauth_recon_ci;
DO $audit$
DECLARE r record; rel record; expected text; routines text[];
BEGIN
 FOR r IN SELECT * FROM pg_roles WHERE rolname IN('fleet_master_preauth_final_ci','fleet_master_preauth_recon_ci') LOOP
  IF NOT r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
  OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
  OR has_schema_privilege(r.oid,'public','CREATE') OR has_schema_privilege(r.oid,'fmr_mfa','CREATE')
  OR has_database_privilege(r.oid,current_database(),'CREATE') THEN RAISE EXCEPTION 'Unexpected completion capability'; END IF;
  expected:=CASE WHEN r.rolname='fleet_master_preauth_final_ci' THEN 'finalize_preauth' ELSE 'reconcile_preauth' END;
  SELECT array_agg(p.proname::text ORDER BY p.proname) INTO routines FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='fmr_mfa' AND has_function_privilege(r.oid,p.oid,'EXECUTE');
  IF routines IS DISTINCT FROM ARRAY[expected] THEN RAISE EXCEPTION 'Unexpected executable completion function'; END IF;
  FOR rel IN SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN('public','fmr_mfa') AND c.relkind IN('r','p','v','m','f') LOOP
   IF has_table_privilege(r.oid,rel.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege(r.oid,rel.oid,'SELECT,INSERT,UPDATE,REFERENCES') THEN RAISE EXCEPTION 'Direct completion table access'; END IF;
  END LOOP;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fleet_master_preauth_recon_owner' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolinherit)
 THEN RAISE EXCEPTION 'Unsafe reconciliation owner'; END IF;
END $audit$;
COMMIT;
\echo ADM06D2C4_RECONCILIATION_CAPABILITY_VERIFIED
