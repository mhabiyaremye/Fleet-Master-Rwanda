-- ADM-06D.1: isolated step-up capability. No grants to existing runtime roles.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable CI installation only'; END IF;
END $guard$;
CREATE ROLE fleet_master_mfa_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_mfa LOGIN PASSWORD 'ci_only_mfa' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_mfa_probe LOGIN PASSWORD 'ci_only_mfa_probe' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE SCHEMA fmr_mfa AUTHORIZATION fleet_master_mfa_owner;
REVOKE ALL ON SCHEMA fmr_mfa FROM PUBLIC;
GRANT USAGE ON SCHEMA fmr_mfa TO fleet_master_mfa,fleet_master_mfa_probe;
-- Provisioning is intentionally fixture-only, not a registration ceremony.
CREATE TABLE fmr_mfa.credential (
 user_id integer PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
 credential_id bytea UNIQUE NOT NULL CHECK(octet_length(credential_id) BETWEEN 16 AND 256),
 public_key bytea NOT NULL CHECK(octet_length(public_key) BETWEEN 64 AND 256),
 sign_count bigint NOT NULL DEFAULT 0 CHECK(sign_count BETWEEN 0 AND 4294967295),
 disabled boolean NOT NULL DEFAULT false
);
CREATE TABLE fmr_mfa.step_up (
 sid uuid PRIMARY KEY REFERENCES public.user_sessions(id) ON DELETE CASCADE,
 challenge_id uuid UNIQUE NOT NULL,
 challenge_digest bytea UNIQUE NOT NULL CHECK(octet_length(challenge_digest)=32),
 user_id integer NOT NULL,
 organization_id bigint NOT NULL,
 membership_id bigint NOT NULL,
 role text NOT NULL CHECK(role IN ('admin','Fleet Manager','Finance Manager')),
 session_version uuid NOT NULL,
 credential_id bytea NOT NULL,
 key_digest bytea NOT NULL CHECK(octet_length(key_digest)=32),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at=created_at+interval '2 minutes'),
 confirmed_at timestamptz CHECK(confirmed_at>=created_at AND confirmed_at<expires_at),
 used_at timestamptz CHECK(used_at>=confirmed_at AND used_at<confirmed_at+interval '5 minutes'),
 CHECK(used_at IS NULL OR confirmed_at IS NOT NULL)
);
CREATE TABLE fmr_mfa.sensitive_event (
 challenge_id uuid PRIMARY KEY,
 sid uuid NOT NULL,
 user_id integer NOT NULL,
 organization_id bigint NOT NULL,
 membership_id bigint NOT NULL,
 role text NOT NULL,
 recorded_at timestamptz NOT NULL
);
ALTER TABLE fmr_mfa.credential OWNER TO fleet_master_mfa_owner;
ALTER TABLE fmr_mfa.step_up OWNER TO fleet_master_mfa_owner;
ALTER TABLE fmr_mfa.sensitive_event OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON ALL TABLES IN SCHEMA fmr_mfa FROM PUBLIC;
GRANT SELECT,INSERT,DELETE ON fmr_mfa.credential TO fleet_master_mfa_probe;
GRANT UPDATE(disabled) ON fmr_mfa.credential TO fleet_master_mfa_probe;
GRANT SELECT,DELETE ON fmr_mfa.step_up,fmr_mfa.sensitive_event TO fleet_master_mfa_probe;
GRANT UPDATE(created_at,expires_at,confirmed_at) ON fmr_mfa.step_up TO fleet_master_mfa_probe;
GRANT USAGE ON SCHEMA public TO fleet_master_mfa_owner;
-- Narrow lock-only columns mirror the existing dormant runtime convention.
-- Owner is NOLOGIN; only fixed routines are executable by the CI capability.
GRANT SELECT(id,email,status),UPDATE(firstname) ON public.users TO fleet_master_mfa_owner;
GRANT SELECT(user_id,organization_id,membership_id,role,status,employee_id),UPDATE(employee_id) ON public.organization_memberships TO fleet_master_mfa_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_mfa_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at,revoked_at),UPDATE(last_activity_at) ON public.user_sessions TO fleet_master_mfa_owner;
-- Private helper; same account -> membership/organization -> session lock order
-- as opaque transaction and recovery. No caller-provided user/tenant authority.
CREATE FUNCTION fmr_mfa.live_context(p_digest bytea,p_version uuid)
 RETURNS TABLE(sid uuid,uid integer,org bigint,member bigint,live_role text)
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE s record; r text; tick timestamptz;
BEGIN
 IF p_digest IS NULL OR octet_length(p_digest)<>32 OR p_version IS NULL THEN RETURN; END IF;
 SELECT id,user_id,organization_id,membership_id INTO s FROM public.user_sessions
 WHERE token_digest=p_digest AND session_version=p_version AND credential_kind='opaque_v1' AND organization_id IS NOT NULL AND membership_id IS NOT NULL;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM id FROM public.users WHERE id=s.user_id AND status='approved' AND lower(btrim(email)) LIKE '%@example.invalid' FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT m.role INTO r FROM public.organization_memberships m JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE m.user_id=s.user_id AND m.organization_id=s.organization_id AND m.membership_id=s.membership_id AND m.status='approved' AND o.status='active'
 AND m.role IN ('admin','Fleet Manager','Finance Manager') AND length(btrim(m.employee_id))>0 FOR SHARE OF m,o;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM id FROM public.user_sessions WHERE id=s.id AND token_digest=p_digest AND session_version=p_version AND credential_kind='opaque_v1'
 AND user_id=s.user_id AND organization_id=s.organization_id AND membership_id=s.membership_id FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 tick:=clock_timestamp();
 PERFORM id FROM public.user_sessions WHERE id=s.id AND revoked_at IS NULL AND created_at<=tick AND last_activity_at<=tick
 AND expires_at>tick AND last_activity_at>tick-interval '10 minutes';
 IF NOT FOUND THEN RETURN; END IF;
 RETURN QUERY SELECT s.id,s.user_id,s.organization_id,s.membership_id,r;
END $fn$;
ALTER FUNCTION fmr_mfa.live_context(bytea,uuid) OWNER TO fleet_master_mfa_owner;
CREATE FUNCTION fmr_mfa.begin_step_up(p_digest bytea,p_version uuid,p_id uuid,p_challenge bytea)
 RETURNS TABLE(credential_id bytea) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE a record; k record; tick timestamptz;
BEGIN
 IF p_id IS NULL OR p_challenge IS NULL OR octet_length(p_challenge)<>32 THEN RETURN; END IF;
 SELECT * INTO a FROM fmr_mfa.live_context(p_digest,p_version);
 IF NOT FOUND THEN RETURN; END IF;
 SELECT c.credential_id,c.public_key INTO k FROM fmr_mfa.credential c WHERE c.user_id=a.uid AND NOT c.disabled FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 tick:=clock_timestamp();
 -- All authority locks are retained; re-evaluate expiration after the final lock.
 PERFORM id FROM public.user_sessions WHERE id=a.sid AND revoked_at IS NULL AND created_at<=tick AND last_activity_at<=tick
 AND expires_at>tick AND last_activity_at>tick-interval '10 minutes';
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO fmr_mfa.step_up AS g(sid,challenge_id,challenge_digest,user_id,organization_id,membership_id,role,session_version,credential_id,key_digest,created_at,expires_at)
 VALUES(a.sid,p_id,p_challenge,a.uid,a.org,a.member,a.live_role,p_version,k.credential_id,sha256(k.public_key),tick,tick+interval '2 minutes')
 ON CONFLICT ON CONSTRAINT step_up_pkey DO UPDATE SET challenge_id=EXCLUDED.challenge_id,challenge_digest=EXCLUDED.challenge_digest,
 user_id=EXCLUDED.user_id,organization_id=EXCLUDED.organization_id,membership_id=EXCLUDED.membership_id,role=EXCLUDED.role,session_version=EXCLUDED.session_version,
 credential_id=EXCLUDED.credential_id,key_digest=EXCLUDED.key_digest,created_at=EXCLUDED.created_at,expires_at=EXCLUDED.expires_at,confirmed_at=NULL,used_at=NULL;
 RETURN QUERY SELECT k.credential_id;
END $fn$;
ALTER FUNCTION fmr_mfa.begin_step_up(bytea,uuid,uuid,bytea) OWNER TO fleet_master_mfa_owner;
CREATE FUNCTION fmr_mfa.read_step_up(p_digest bytea,p_version uuid,p_id uuid)
 RETURNS TABLE(challenge_digest bytea,credential_id bytea,public_key bytea,sign_count text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE a record; k record; g record; tick timestamptz;
BEGIN
 SELECT * INTO a FROM fmr_mfa.live_context(p_digest,p_version);
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO k FROM fmr_mfa.credential c WHERE c.user_id=a.uid AND NOT c.disabled FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO g FROM fmr_mfa.step_up x WHERE x.sid=a.sid AND x.challenge_id=p_id AND x.user_id=a.uid AND x.organization_id=a.org
 AND x.membership_id=a.member AND x.role=a.live_role AND x.session_version=p_version AND x.credential_id=k.credential_id
 AND x.key_digest=sha256(k.public_key) FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 tick:=clock_timestamp();
 -- All authority locks are retained; re-evaluate expiration after the final lock.
 PERFORM id FROM public.user_sessions WHERE id=a.sid AND revoked_at IS NULL AND created_at<=tick AND last_activity_at<=tick
 AND expires_at>tick AND last_activity_at>tick-interval '10 minutes';
 IF NOT FOUND THEN RETURN; END IF;
 IF g.confirmed_at IS NOT NULL OR g.created_at>tick OR g.expires_at<=tick THEN RETURN; END IF;
 RETURN QUERY SELECT g.challenge_digest,k.credential_id,k.public_key,k.sign_count::text;
END $fn$;
ALTER FUNCTION fmr_mfa.read_step_up(bytea,uuid,uuid) OWNER TO fleet_master_mfa_owner;
-- Called only by the trusted disposable verifier after ES256 verification.
-- Recheck challenge, exact key, counter, authority and time under fresh locks.
CREATE FUNCTION fmr_mfa.confirm_step_up(p_digest bytea,p_version uuid,p_id uuid,p_challenge bytea,p_credential bytea,p_key bytea,p_previous bigint,p_count bigint)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE a record; k record; g record; tick timestamptz;
BEGIN
 IF p_challenge IS NULL OR p_credential IS NULL OR p_key IS NULL OR p_previous IS NULL OR p_count IS NULL OR p_count<=p_previous OR p_count>4294967295 THEN RETURN false; END IF;
 SELECT * INTO a FROM fmr_mfa.live_context(p_digest,p_version);
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO k FROM fmr_mfa.credential c WHERE c.user_id=a.uid AND NOT c.disabled AND c.credential_id=p_credential AND sha256(c.public_key)=p_key AND c.sign_count=p_previous FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO g FROM fmr_mfa.step_up x WHERE x.sid=a.sid AND x.challenge_id=p_id AND x.challenge_digest=p_challenge AND x.user_id=a.uid
 AND x.organization_id=a.org AND x.membership_id=a.member AND x.role=a.live_role AND x.session_version=p_version AND x.credential_id=k.credential_id AND x.key_digest=p_key FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 tick:=clock_timestamp();
 -- All authority locks are retained; re-evaluate expiration after the final lock.
 PERFORM id FROM public.user_sessions WHERE id=a.sid AND revoked_at IS NULL AND created_at<=tick AND last_activity_at<=tick
 AND expires_at>tick AND last_activity_at>tick-interval '10 minutes';
 IF NOT FOUND THEN RETURN false; END IF;
 IF g.confirmed_at IS NOT NULL OR g.created_at>tick OR g.expires_at<=tick THEN RETURN false; END IF;
 UPDATE fmr_mfa.credential SET sign_count=p_count WHERE user_id=a.uid;
 UPDATE fmr_mfa.step_up SET confirmed_at=tick WHERE sid=a.sid AND challenge_id=p_id;
 RETURN true;
END $fn$;
ALTER FUNCTION fmr_mfa.confirm_step_up(bytea,uuid,uuid,bytea,bytea,bytea,bigint,bigint) OWNER TO fleet_master_mfa_owner;
-- Single fixed synthetic mutation; proof consumption and effect commit together.
-- Not a grant for general business SQL and never callable by ordinary runtime.
CREATE FUNCTION fmr_mfa.perform_sensitive(p_digest bytea,p_version uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE a record; k record; g record; tick timestamptz;
BEGIN
 SELECT * INTO a FROM fmr_mfa.live_context(p_digest,p_version);
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO k FROM fmr_mfa.credential c WHERE c.user_id=a.uid AND NOT c.disabled FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO g FROM fmr_mfa.step_up x WHERE x.sid=a.sid AND x.user_id=a.uid AND x.organization_id=a.org AND x.membership_id=a.member
 AND x.role=a.live_role AND x.session_version=p_version AND x.credential_id=k.credential_id AND x.key_digest=sha256(k.public_key) FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 tick:=clock_timestamp();
 -- All authority locks are retained; re-evaluate expiration after the final lock.
 PERFORM id FROM public.user_sessions WHERE id=a.sid AND revoked_at IS NULL AND created_at<=tick AND last_activity_at<=tick
 AND expires_at>tick AND last_activity_at>tick-interval '10 minutes';
 IF NOT FOUND THEN RETURN false; END IF;
 IF g.confirmed_at IS NULL OR g.used_at IS NOT NULL OR g.confirmed_at>tick OR g.confirmed_at<=tick-interval '5 minutes' THEN RETURN false; END IF;
 UPDATE fmr_mfa.step_up SET used_at=tick WHERE sid=a.sid AND challenge_id=g.challenge_id;
 INSERT INTO fmr_mfa.sensitive_event VALUES(g.challenge_id,a.sid,a.uid,a.org,a.member,a.live_role,tick);
 RETURN true;
END $fn$;
ALTER FUNCTION fmr_mfa.perform_sensitive(bytea,uuid) OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA fmr_mfa FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.begin_step_up(bytea,uuid,uuid,bytea),fmr_mfa.read_step_up(bytea,uuid,uuid),
 fmr_mfa.confirm_step_up(bytea,uuid,uuid,bytea,bytea,bytea,bigint,bigint),fmr_mfa.perform_sensitive(bytea,uuid) TO fleet_master_mfa;
COMMIT;
