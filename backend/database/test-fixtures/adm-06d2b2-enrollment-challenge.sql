-- Disposable enrollment challenge and finalization; install after bootstrap.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR to_regclass('fmr_mfa.enrollment_bootstrap') IS NULL
 THEN RAISE EXCEPTION 'Disposable enrollment fixture only'; END IF;
END $guard$;
-- Dedicated executor, separate from existing MFA and general runtime roles.
CREATE ROLE fleet_master_enrollment_ci NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA fmr_mfa TO fleet_master_enrollment_ci;
-- Serialize per account before taking the existing live-context locks.
-- A concurrent authority mutation must complete before context is validated.
CREATE FUNCTION fmr_mfa.enrollment_context(p_digest bytea,p_version uuid)
 RETURNS TABLE(sid uuid,uid integer,org bigint,member bigint,live_role text)
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE u integer;
BEGIN
 SELECT s.user_id INTO u FROM public.user_sessions s
 WHERE s.token_digest=p_digest AND s.session_version=p_version AND s.credential_kind='opaque_v1';
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM id FROM public.users WHERE id=u FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 RETURN QUERY SELECT a.sid,a.uid,a.org,a.member,a.live_role FROM fmr_mfa.live_context(p_digest,p_version) a WHERE a.uid=u;
END $fn$;
ALTER FUNCTION fmr_mfa.enrollment_context(bytea,uuid) OWNER TO fleet_master_mfa_owner;
CREATE FUNCTION fmr_mfa.begin_enrollment(p_digest bytea,p_version uuid,p_grant bytea,p_id uuid,p_challenge bytea)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE a record; g record; tick timestamptz;
BEGIN
 IF p_grant IS NULL OR octet_length(p_grant)<>32 OR p_id IS NULL
 OR p_challenge IS NULL OR octet_length(p_challenge)<>32 THEN RETURN false; END IF;
 SELECT * INTO a FROM fmr_mfa.enrollment_context(p_digest,p_version);
 IF NOT FOUND OR EXISTS(SELECT 1 FROM fmr_mfa.credential WHERE user_id=a.uid) THEN RETURN false; END IF;
 SELECT * INTO g FROM fmr_mfa.enrollment_bootstrap b WHERE b.user_id=a.uid
 AND b.sid=a.sid AND b.organization_id=a.org AND b.membership_id=a.member
 AND b.role=a.live_role AND b.session_version=p_version AND b.grant_digest=p_grant
 AND b.challenge_id IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 tick:=clock_timestamp();
 IF g.created_at>tick OR g.expires_at<=tick OR g.generations IS DISTINCT FROM
 fmr_mfa.enrollment_generations(a.uid,a.member,a.org) THEN RETURN false; END IF;
 PERFORM id FROM public.user_sessions WHERE id=a.sid AND revoked_at IS NULL AND created_at<=tick
 AND last_activity_at<=tick AND expires_at>tick AND last_activity_at>tick-interval '10 minutes';
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE fmr_mfa.enrollment_bootstrap SET challenge_id=p_id,challenge_digest=p_challenge,
 challenge_expires_at=least(g.expires_at,tick+interval '2 minutes') WHERE user_id=a.uid;
 RETURN FOUND;
END $fn$;
ALTER FUNCTION fmr_mfa.begin_enrollment(bytea,uuid,bytea,uuid,bytea) OWNER TO fleet_master_mfa_owner;
-- Only a trusted verifier may call finalization after successful library
-- verification. The database does not independently verify WebAuthn signatures.
-- The public key is canonical P-256 SPKI, converted from verified COSE by
-- the future adapter; the database validates bounds, not the key encoding.
CREATE FUNCTION fmr_mfa.finish_enrollment(p_digest bytea,p_version uuid,p_id uuid,p_challenge bytea,p_credential bytea,p_spki bytea,p_count bigint)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE a record; g record; tick timestamptz;
BEGIN
 IF p_id IS NULL OR p_challenge IS NULL OR octet_length(p_challenge)<>32
 OR p_credential IS NULL OR octet_length(p_credential) NOT BETWEEN 16 AND 256
 OR p_spki IS NULL OR octet_length(p_spki) NOT BETWEEN 64 AND 256
 OR p_count IS NULL OR p_count NOT BETWEEN 0 AND 4294967295 THEN RETURN false; END IF;
 SELECT * INTO a FROM fmr_mfa.enrollment_context(p_digest,p_version);
 IF NOT FOUND OR EXISTS(SELECT 1 FROM fmr_mfa.credential WHERE user_id=a.uid) THEN RETURN false; END IF;
 SELECT * INTO g FROM fmr_mfa.enrollment_bootstrap b WHERE b.user_id=a.uid
 AND b.sid=a.sid AND b.organization_id=a.org AND b.membership_id=a.member
 AND b.role=a.live_role AND b.session_version=p_version AND b.challenge_id=p_id
 AND b.challenge_digest=p_challenge FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 tick:=clock_timestamp();
 IF g.created_at>tick OR g.expires_at<=tick OR g.challenge_expires_at<=tick
 OR g.generations IS DISTINCT FROM fmr_mfa.enrollment_generations(a.uid,a.member,a.org) THEN RETURN false; END IF;
 PERFORM id FROM public.user_sessions WHERE id=a.sid AND revoked_at IS NULL AND created_at<=tick
 AND last_activity_at<=tick AND expires_at>tick AND last_activity_at>tick-interval '10 minutes';
 IF NOT FOUND THEN RETURN false; END IF;
 -- Global unique index arbitrates duplicate credentials across accounts.
 INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count)
 VALUES(a.uid,p_credential,p_spki,p_count) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Recheck time after a possibly blocking uniqueness check. Raising rolls
 -- back both credential insertion and any generation-trigger side effects.
 tick:=clock_timestamp();
 IF g.expires_at<=tick OR g.challenge_expires_at<=tick OR NOT EXISTS(
 SELECT 1 FROM public.user_sessions WHERE id=a.sid AND revoked_at IS NULL
 AND created_at<=tick AND last_activity_at<=tick AND expires_at>tick
 AND last_activity_at>tick-interval '10 minutes') THEN RAISE EXCEPTION 'Enrollment expired'; END IF;
 DELETE FROM fmr_mfa.enrollment_bootstrap WHERE user_id=a.uid AND challenge_id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Enrollment state lost'; END IF;
 RETURN true;
END $fn$;
ALTER FUNCTION fmr_mfa.finish_enrollment(bytea,uuid,uuid,bytea,bytea,bytea,bigint) OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON FUNCTION fmr_mfa.enrollment_context(bytea,uuid),
 fmr_mfa.begin_enrollment(bytea,uuid,bytea,uuid,bytea),
 fmr_mfa.finish_enrollment(bytea,uuid,uuid,bytea,bytea,bytea,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.begin_enrollment(bytea,uuid,bytea,uuid,bytea),
 fmr_mfa.finish_enrollment(bytea,uuid,uuid,bytea,bytea,bytea,bigint) TO fleet_master_enrollment_ci;
-- Test-only clock fixture: adjust existing state backwards, never extend it.
-- Separate from issuer, executor and general runtime. No direct table grants.
CREATE ROLE fleet_master_enrollment_clock_ci NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA fmr_mfa TO fleet_master_enrollment_clock_ci;
CREATE FUNCTION fmr_mfa.expire_enrollment_fixture(p_uid integer,p_grant boolean)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE tick timestamptz;
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'fleet_master_enrollment_clock_ci' THEN RETURN false; END IF;
 PERFORM id FROM public.users WHERE id=p_uid AND email LIKE '%@example.invalid' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 tick:=clock_timestamp();
 IF p_grant THEN
 UPDATE fmr_mfa.enrollment_bootstrap SET created_at=tick-interval '6 minutes',expires_at=tick-interval '1 minute',
 challenge_expires_at=CASE WHEN challenge_id IS NULL THEN NULL ELSE tick-interval '2 minutes' END
 WHERE user_id=p_uid;
 ELSE
 UPDATE fmr_mfa.enrollment_bootstrap SET challenge_expires_at=tick-interval '1 second',
 created_at=least(created_at,tick-interval '3 seconds'),
 expires_at=least(created_at,tick-interval '3 seconds')+interval '5 minutes'
 WHERE user_id=p_uid AND challenge_id IS NOT NULL AND expires_at>tick;
 END IF;
 RETURN FOUND;
END $fn$;
ALTER FUNCTION fmr_mfa.expire_enrollment_fixture(integer,boolean) OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON FUNCTION fmr_mfa.expire_enrollment_fixture(integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.expire_enrollment_fixture(integer,boolean) TO fleet_master_enrollment_clock_ci;
-- No login or membership assigned; no application path is enabled.
COMMIT;
