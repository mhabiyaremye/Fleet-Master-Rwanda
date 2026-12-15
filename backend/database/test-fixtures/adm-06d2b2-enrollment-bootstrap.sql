-- ADM-06D.2B.2 first slice: trusted bootstrap state, not a live enrollment route.
-- Install only in the disposable assignment database after D.2A.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR to_regclass('fmr_mfa.security_generation') IS NULL
 OR to_regprocedure('fmr_mfa.live_context(bytea,uuid)') IS NULL
 THEN RAISE EXCEPTION 'Disposable enrollment fixture only'; END IF;
END $guard$;
-- Retained independently of account/session/bootstrap deletion. No runtime
-- role can read, change or remove issued digest tombstones.
CREATE TABLE fmr_mfa.enrollment_grant_use (
 grant_digest bytea PRIMARY KEY CHECK(octet_length(grant_digest)=32),
 issued_at timestamptz NOT NULL
);
ALTER TABLE fmr_mfa.enrollment_grant_use OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON fmr_mfa.enrollment_grant_use FROM PUBLIC;
CREATE TABLE fmr_mfa.enrollment_bootstrap (
 user_id integer PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
 sid uuid NOT NULL REFERENCES public.user_sessions(id) ON DELETE CASCADE,
 organization_id bigint NOT NULL,
 membership_id bigint NOT NULL,
 role text NOT NULL CHECK(role IN ('admin','Fleet Manager','Finance Manager')),
 session_version uuid NOT NULL,
 grant_digest bytea UNIQUE NOT NULL REFERENCES fmr_mfa.enrollment_grant_use(grant_digest) CHECK(octet_length(grant_digest)=32),
 generations bigint[] NOT NULL CHECK(cardinality(generations)=4 AND array_position(generations,NULL) IS NULL),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at=created_at+interval '5 minutes'),
 challenge_id uuid UNIQUE,
 challenge_digest bytea UNIQUE CHECK(octet_length(challenge_digest)=32),
 challenge_expires_at timestamptz,
 CHECK((challenge_id IS NULL AND challenge_digest IS NULL AND challenge_expires_at IS NULL)
 OR (challenge_id IS NOT NULL AND challenge_digest IS NOT NULL AND challenge_expires_at IS NOT NULL
 AND challenge_expires_at<=expires_at AND challenge_expires_at>created_at))
);
ALTER TABLE fmr_mfa.enrollment_bootstrap OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON fmr_mfa.enrollment_bootstrap FROM PUBLIC;
-- Caller must hold the live authority locks. Missing generation means initial
-- state only; retained D.2A tombstones prevent reuse after authority changes.
CREATE FUNCTION fmr_mfa.enrollment_generations(p_uid integer,p_member bigint,p_org bigint)
 RETURNS bigint[] LANGUAGE sql SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT ARRAY[
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='account' AND subject_id=p_uid),0),
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='membership' AND subject_id=p_member),0),
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='organization' AND subject_id=p_org),0),
 coalesce((SELECT generation FROM fmr_mfa.security_generation WHERE scope='credential' AND subject_id=p_uid),0)]::bigint[]
$fn$;
ALTER FUNCTION fmr_mfa.enrollment_generations(integer,bigint,bigint) OWNER TO fleet_master_mfa_owner;
-- Independent CI provisioning authority only. No grant to the application or
-- ordinary MFA executor. A live password session alone cannot invoke issuance.
-- The trusted provisioner supplies the digest of a separate random 32-byte
-- one-time grant after independent authorization of the synthetic subject.
CREATE FUNCTION fmr_mfa.issue_enrollment_bootstrap(p_digest bytea,p_version uuid,p_grant bytea)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE a record; tick timestamptz; u integer;
BEGIN
 IF p_grant IS NULL OR octet_length(p_grant)<>32 THEN RETURN false; END IF;
 -- Same account-first order as enrollment_context; never upgrade a
 -- shared account lock after acquiring session/membership locks.
 SELECT s.user_id INTO u FROM public.user_sessions s
 WHERE s.token_digest=p_digest AND s.session_version=p_version AND s.credential_kind='opaque_v1';
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM id FROM public.users WHERE id=u FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO a FROM fmr_mfa.live_context(p_digest,p_version) c WHERE c.uid=u;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM fmr_mfa.credential WHERE user_id=a.uid) THEN RETURN false; END IF;
 tick:=clock_timestamp();
 PERFORM id FROM public.user_sessions WHERE id=a.sid AND revoked_at IS NULL AND created_at<=tick
 AND last_activity_at<=tick AND expires_at>tick AND last_activity_at>tick-interval '10 minutes';
 IF NOT FOUND THEN RETURN false; END IF;
 -- Existing grants are never silently replaced, even if expired.
 IF EXISTS(SELECT 1 FROM fmr_mfa.enrollment_bootstrap WHERE user_id=a.uid) THEN RETURN false; END IF;
 INSERT INTO fmr_mfa.enrollment_grant_use(grant_digest,issued_at)
 VALUES(p_grant,tick) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO fmr_mfa.enrollment_bootstrap(user_id,sid,organization_id,membership_id,role,session_version,grant_digest,generations,created_at,expires_at)
 VALUES(a.uid,a.sid,a.org,a.member,a.live_role,p_version,p_grant,fmr_mfa.enrollment_generations(a.uid,a.member,a.org),tick,tick+interval '5 minutes')
 ;
 RETURN true;
END $fn$;
ALTER FUNCTION fmr_mfa.issue_enrollment_bootstrap(bytea,uuid,bytea) OWNER TO fleet_master_mfa_owner;
-- Explicit single-subject cleanup by the independent synthetic issuer only.
-- No scan, batch deletion, credential change, receipt or tombstone deletion.
-- Exact old grant binding prevents a delayed cleanup removing a fresh grant.
CREATE FUNCTION fmr_mfa.cleanup_expired_enrollment(p_digest bytea,p_version uuid,p_grant bytea)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE a record; u integer; tick timestamptz;
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'fleet_master_enrollment_issuer_ci'
 OR p_grant IS NULL OR octet_length(p_grant)<>32 THEN RETURN false; END IF;
 SELECT s.user_id INTO u FROM public.user_sessions s
 WHERE s.token_digest=p_digest AND s.session_version=p_version AND s.credential_kind='opaque_v1';
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM id FROM public.users WHERE id=u FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO a FROM fmr_mfa.live_context(p_digest,p_version) c WHERE c.uid=u;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM fmr_mfa.credential WHERE user_id=u) THEN RETURN false; END IF;
 tick:=clock_timestamp();
 DELETE FROM fmr_mfa.enrollment_bootstrap b WHERE b.user_id=u AND b.sid=a.sid
 AND b.organization_id=a.org AND b.membership_id=a.member AND b.session_version=p_version
 AND b.grant_digest=p_grant AND (b.expires_at<=tick OR b.challenge_expires_at<=tick);
 RETURN FOUND;
END $fn$;
ALTER FUNCTION fmr_mfa.cleanup_expired_enrollment(bytea,uuid,bytea) OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON FUNCTION fmr_mfa.cleanup_expired_enrollment(bytea,uuid,bytea) FROM PUBLIC;
-- A session security transition invalidates bootstrap even on disable/restore.
CREATE FUNCTION fmr_mfa.invalidate_enrollment_session()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF ROW(OLD.id,OLD.user_id,OLD.organization_id,OLD.membership_id,OLD.credential_kind,
 OLD.token_digest,OLD.session_version,OLD.created_at,OLD.expires_at,OLD.revoked_at)
 IS DISTINCT FROM ROW(NEW.id,NEW.user_id,NEW.organization_id,NEW.membership_id,NEW.credential_kind,
 NEW.token_digest,NEW.session_version,NEW.created_at,NEW.expires_at,NEW.revoked_at) THEN
 DELETE FROM fmr_mfa.enrollment_bootstrap WHERE sid=OLD.id OR sid=NEW.id;
 END IF;
 RETURN NEW;
END $fn$;
ALTER FUNCTION fmr_mfa.invalidate_enrollment_session() OWNER TO fleet_master_mfa_owner;
CREATE TRIGGER mfa_enrollment_session_invalidation AFTER UPDATE ON public.user_sessions
 FOR EACH ROW EXECUTE FUNCTION fmr_mfa.invalidate_enrollment_session();
REVOKE ALL ON FUNCTION fmr_mfa.enrollment_generations(integer,bigint,bigint),
 fmr_mfa.issue_enrollment_bootstrap(bytea,uuid,bytea),fmr_mfa.invalidate_enrollment_session() FROM PUBLIC;
-- Deliberately no runtime or probe grants, no challenge consumption or
-- credential mutation routine in this slice. Expired rows fail closed until
-- explicit trusted cleanup; no automatic replacement is permitted.
COMMIT;
