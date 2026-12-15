-- Disposable CI capability only. No existing runtime privileges changed.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable CI installation only'; END IF;
END $guard$;
CREATE ROLE fleet_master_recovery_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_recovery LOGIN PASSWORD 'ci_only_recovery' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_recovery_probe LOGIN PASSWORD 'ci_only_recovery_probe' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE SCHEMA fmr_recovery AUTHORIZATION fleet_master_recovery_owner;
REVOKE ALL ON SCHEMA fmr_recovery FROM PUBLIC;
GRANT USAGE ON SCHEMA fmr_recovery TO fleet_master_recovery;
CREATE TABLE fmr_recovery.reset_token (
 user_id integer PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
 token_digest bytea UNIQUE NOT NULL CHECK(octet_length(token_digest)=32),
 password_fingerprint bytea NOT NULL CHECK(octet_length(password_fingerprint)=32),
 email_fingerprint bytea NOT NULL CHECK(octet_length(email_fingerprint)=32),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at=created_at+interval '30 minutes'),
 consumed_at timestamptz CHECK(consumed_at>=created_at AND consumed_at<expires_at)
);
ALTER TABLE fmr_recovery.reset_token OWNER TO fleet_master_recovery_owner;
REVOKE ALL ON TABLE fmr_recovery.reset_token FROM PUBLIC;
-- Synthetic time manipulation and observation are separate from recovery execution.
GRANT USAGE ON SCHEMA fmr_recovery TO fleet_master_recovery_probe;
GRANT SELECT,DELETE ON fmr_recovery.reset_token TO fleet_master_recovery_probe;
GRANT UPDATE(created_at,expires_at) ON fmr_recovery.reset_token TO fleet_master_recovery_probe;
GRANT USAGE ON SCHEMA public TO fleet_master_recovery_owner;
GRANT SELECT(id,email,password,status),UPDATE(password) ON public.users TO fleet_master_recovery_owner;
GRANT SELECT(user_id,revoked_at),UPDATE(revoked_at,revocation_reason) ON public.user_sessions TO fleet_master_recovery_owner;
-- Request and consume lock the global account first, as opaque issuance does.
-- One outstanding token per account; no raw token or recipient persisted.
CREATE FUNCTION fmr_recovery.issue(p_email text,p_digest bytea) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE u record; tick timestamptz;
BEGIN
 IF p_email IS NULL OR octet_length(p_email)>1024 OR p_digest IS NULL OR octet_length(p_digest)<>32 THEN RETURN false; END IF;
 SELECT id,email,password INTO u FROM public.users WHERE lower(btrim(email))=lower(btrim(p_email)) AND status='approved' AND lower(btrim(email)) LIKE '%@example.invalid' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 tick:=clock_timestamp();
 INSERT INTO fmr_recovery.reset_token(user_id,token_digest,password_fingerprint,email_fingerprint,created_at,expires_at,consumed_at)
 VALUES(u.id,p_digest,sha256(convert_to(u.password,'UTF8')),sha256(convert_to(lower(btrim(u.email)),'UTF8')),tick,tick+interval '30 minutes',NULL)
 ON CONFLICT(user_id) DO UPDATE SET token_digest=EXCLUDED.token_digest,password_fingerprint=EXCLUDED.password_fingerprint,
 email_fingerprint=EXCLUDED.email_fingerprint,created_at=EXCLUDED.created_at,expires_at=EXCLUDED.expires_at,consumed_at=NULL;
 RETURN true;
END $fn$;
ALTER FUNCTION fmr_recovery.issue(text,bytea) OWNER TO fleet_master_recovery_owner;
CREATE FUNCTION fmr_recovery.consume(p_digest bytea,p_hash text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE target integer; u record; token record; tick timestamptz;
BEGIN
 IF p_digest IS NULL OR octet_length(p_digest)<>32 OR p_hash IS NULL OR
 p_hash !~ '^fmr-argon2id-v1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$' THEN RETURN false; END IF;
 SELECT user_id INTO target FROM fmr_recovery.reset_token WHERE token_digest=p_digest;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT id,email,password INTO u FROM public.users WHERE id=target AND status='approved' AND lower(btrim(email)) LIKE '%@example.invalid' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO token FROM fmr_recovery.reset_token WHERE user_id=target AND token_digest=p_digest FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 tick:=clock_timestamp();
 IF token.consumed_at IS NOT NULL OR token.created_at>tick OR token.expires_at<=tick
 OR token.password_fingerprint<>sha256(convert_to(u.password,'UTF8'))
 OR token.email_fingerprint<>sha256(convert_to(lower(btrim(u.email)),'UTF8')) THEN RETURN false; END IF;
 UPDATE public.users SET password=p_hash WHERE id=target;
 UPDATE public.user_sessions SET revoked_at=tick,revocation_reason='password_reset' WHERE user_id=target AND revoked_at IS NULL;
 UPDATE fmr_recovery.reset_token SET consumed_at=tick WHERE user_id=target AND token_digest=p_digest;
 RETURN true;
END $fn$;
ALTER FUNCTION fmr_recovery.consume(bytea,text) OWNER TO fleet_master_recovery_owner;
REVOKE ALL ON FUNCTION fmr_recovery.issue(text,bytea),fmr_recovery.consume(bytea,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_recovery.issue(text,bytea),fmr_recovery.consume(bytea,text) TO fleet_master_recovery;
COMMIT;
