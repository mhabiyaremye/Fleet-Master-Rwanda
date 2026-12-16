-- ADM-06D.2C.2 initial slice. Disposable schema only; not installed by CI yet.
-- No session issuance, assertion confirmation, live route or existing runtime grant.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR to_regclass('fmr_mfa.enrollment_outcome') IS NULL
 OR to_regprocedure('fmr_mfa.enrollment_generations(integer,bigint,bigint)') IS NULL
 THEN RAISE EXCEPTION 'Disposable preauthentication fixture only'; END IF;
END $guard$;
CREATE ROLE fleet_master_preauth_issuer_ci NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_preauth_claim_ci NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA fmr_mfa TO fleet_master_preauth_issuer_ci,fleet_master_preauth_claim_ci;
-- Separate NOLOGIN owner for password access: do not broaden the existing MFA owner.
CREATE ROLE fleet_master_preauth_password_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA public,fmr_mfa TO fleet_master_preauth_password_owner;
GRANT SELECT(id,email,status,password),UPDATE(firstname) ON public.users TO fleet_master_preauth_password_owner;
GRANT SELECT ON fmr_mfa.security_generation TO fleet_master_preauth_password_owner;
-- Only the isolated trusted password service may obtain a synthetic hash snapshot.
CREATE FUNCTION fmr_mfa.preauth_password_snapshot(p_email text)
 RETURNS TABLE(user_id integer,password_hash text,account_generation bigint,snapshot_at text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF current_database()<>'fleet_master_assignment_test'
 OR session_user<>'fleet_master_preauth_issuer_ci'
 OR p_email IS NULL OR octet_length(p_email)>254
 OR lower(btrim(p_email)) NOT LIKE '%@example.invalid' THEN RETURN; END IF;
 SELECT u.id,u.password::text INTO user_id,password_hash
 FROM public.users u
 WHERE lower(btrim(u.email))=lower(btrim(p_email)) AND u.status='approved'
 AND u.password IS NOT NULL AND octet_length(u.password) BETWEEN 1 AND 1024
 FOR SHARE OF u;
 IF NOT FOUND THEN RETURN; END IF;
 -- Read generation in a fresh statement after acquiring the account lock.
 SELECT coalesce((SELECT g.generation FROM fmr_mfa.security_generation g
 WHERE g.scope='account' AND g.subject_id=user_id),0::bigint)
 INTO account_generation;
 -- Conservative deadline starts before password comparison, not after issuance.
 snapshot_at:=clock_timestamp()::text;
 RETURN NEXT;
END $fn$;
ALTER FUNCTION fmr_mfa.preauth_password_snapshot(text) OWNER TO fleet_master_preauth_password_owner;
REVOKE ALL ON FUNCTION fmr_mfa.preauth_password_snapshot(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.preauth_password_snapshot(text) TO fleet_master_preauth_issuer_ci;
-- Private exact hash recheck, callable only by the existing NOLOGIN MFA owner.
-- No password hash is returned to that owner or stored in preauth state.
CREATE FUNCTION fmr_mfa.preauth_password_matches(p_uid integer,p_hash text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF current_database()<>'fleet_master_assignment_test'
 OR session_user<>'fleet_master_preauth_issuer_ci'
 OR p_hash IS NULL OR octet_length(p_hash) NOT BETWEEN 1 AND 1024 THEN RETURN false; END IF;
 PERFORM id FROM public.users WHERE id=p_uid AND status='approved'
 AND lower(btrim(email)) LIKE '%@example.invalid' AND password=p_hash FOR SHARE;
 RETURN FOUND;
END $fn$;
ALTER FUNCTION fmr_mfa.preauth_password_matches(integer,text) OWNER TO fleet_master_preauth_password_owner;
REVOKE ALL ON FUNCTION fmr_mfa.preauth_password_matches(integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.preauth_password_matches(integer,text) TO fleet_master_mfa_owner;
-- Serialize admission capacity independently of authority locks. All issue
-- operations take this row first; claims never acquire it. Future cleanup must
-- use the same capacity-first order and must not reopen a claimed operation.
CREATE TABLE fmr_mfa.preauth_capacity (
 singleton boolean PRIMARY KEY CHECK(singleton)
);
INSERT INTO fmr_mfa.preauth_capacity VALUES(true);
CREATE TABLE fmr_mfa.preauth_operation (
 operation_id uuid PRIMARY KEY,
 token_digest bytea UNIQUE NOT NULL CHECK(octet_length(token_digest)=32),
 challenge_digest bytea UNIQUE NOT NULL CHECK(octet_length(challenge_digest)=32),
 user_id integer NOT NULL,
 organization_id bigint NOT NULL,
 membership_id bigint NOT NULL,
 role text NOT NULL CHECK(role IN ('admin','Fleet Manager','Finance Manager')),
 credential_id bytea NOT NULL CHECK(octet_length(credential_id) BETWEEN 16 AND 256),
 key_digest bytea NOT NULL CHECK(octet_length(key_digest)=32),
 generations bigint[] NOT NULL CHECK(cardinality(generations)=4 AND array_position(generations,NULL) IS NULL),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at=created_at+interval '2 minutes'),
 claimed_at timestamptz,
 claim_digest bytea UNIQUE CHECK(octet_length(claim_digest)=32),
 CHECK((claimed_at IS NULL AND claim_digest IS NULL) OR
 (claimed_at>=created_at AND claimed_at<expires_at AND claim_digest IS NOT NULL AND claimed_at IS NOT NULL))
);
CREATE INDEX preauth_operation_account_idx ON fmr_mfa.preauth_operation(user_id,expires_at);
CREATE INDEX preauth_operation_expiry_idx ON fmr_mfa.preauth_operation(expires_at);
ALTER TABLE fmr_mfa.preauth_capacity OWNER TO fleet_master_mfa_owner;
ALTER TABLE fmr_mfa.preauth_operation OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON fmr_mfa.preauth_capacity,fmr_mfa.preauth_operation FROM PUBLIC;
-- Trusted issuer verifies the password outside database locks against the
-- restricted snapshot. Issuance rechecks exact hash and account generation
-- under locks. The issuer is a trusted service, not a proof of bcrypt execution;
-- no browser input may supply the verified hash or generation.
-- Both roles remain NOLOGIN pending adapter and disposable CI integration.
CREATE FUNCTION fmr_mfa.issue_preauth(
 p_uid integer,p_org bigint,p_account_generation bigint,p_verified_hash text,p_id uuid,
 p_token bytea,p_challenge bytea,p_snapshot_at timestamptz)
 RETURNS TABLE(credential_id bytea) LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE a record; k record; g bigint[]; tick timestamptz;
BEGIN
 IF current_database()<>'fleet_master_assignment_test'
 OR session_user<>'fleet_master_preauth_issuer_ci'
 OR p_uid IS NULL OR p_uid<=0 OR p_org IS NULL OR p_org<=0
 OR p_account_generation IS NULL OR p_account_generation<0 OR p_id IS NULL
 OR p_token IS NULL OR octet_length(p_token)<>32
 OR p_challenge IS NULL OR octet_length(p_challenge)<>32
 OR p_snapshot_at IS NULL OR NOT isfinite(p_snapshot_at) THEN RETURN; END IF;
 PERFORM singleton FROM fmr_mfa.preauth_capacity WHERE singleton FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM id FROM public.users WHERE id=p_uid AND status='approved'
 AND lower(btrim(email)) LIKE '%@example.invalid' FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT m.membership_id,m.role INTO a FROM public.organization_memberships m
 JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE m.user_id=p_uid AND m.organization_id=p_org AND m.status='approved'
 AND o.status='active' AND m.role IN ('admin','Fleet Manager','Finance Manager')
 AND length(btrim(m.employee_id))>0 FOR SHARE OF m,o;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT c.credential_id,c.public_key INTO k FROM fmr_mfa.credential c
 WHERE c.user_id=p_uid AND NOT c.disabled FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 g:=fmr_mfa.enrollment_generations(p_uid,a.membership_id,p_org);
 IF g[1] IS DISTINCT FROM p_account_generation
 OR NOT fmr_mfa.preauth_password_matches(p_uid,p_verified_hash) THEN RETURN; END IF;
 tick:=clock_timestamp();
 IF p_snapshot_at>tick OR p_snapshot_at+interval '2 minutes'<=tick THEN RETURN; END IF;
 -- Retain all digests and operation IDs for disposable database lifetime.
 -- Expired rows are not active; a claimed row remains a permanent replay fence.
 -- Separate verifier lease admission must bound active crypto work even after expiry.
 IF EXISTS(SELECT 1 FROM fmr_mfa.preauth_operation WHERE user_id=p_uid AND expires_at>tick)
 OR (SELECT count(*) FROM fmr_mfa.preauth_operation WHERE expires_at>tick)>=2048
 -- Disposable lifetime storage ceiling. Never evict a replay fence to admit work.
 OR (SELECT count(*) FROM fmr_mfa.preauth_operation)>=8192
 THEN RETURN; END IF;
 -- Recheck after capacity reads, immediately before writing.
 tick:=clock_timestamp();
 IF p_snapshot_at>tick OR p_snapshot_at+interval '2 minutes'<=tick THEN RETURN; END IF;
 INSERT INTO fmr_mfa.preauth_operation(operation_id,token_digest,challenge_digest,user_id,organization_id,membership_id,role,credential_id,key_digest,generations,created_at,expires_at)
 VALUES(p_id,p_token,p_challenge,p_uid,p_org,a.membership_id,a.role,k.credential_id,sha256(k.public_key),g,p_snapshot_at,p_snapshot_at+interval '2 minutes')
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN; END IF;
 RETURN QUERY SELECT k.credential_id;
END $fn$;
ALTER FUNCTION fmr_mfa.issue_preauth(integer,bigint,bigint,text,uuid,bytea,bytea,timestamptz) OWNER TO fleet_master_mfa_owner;
-- Resolve admission identity from the exact bearer binding, never the request body.
-- This read is non-authorizing; claim_preauth revalidates all authority under locks.
CREATE FUNCTION fmr_mfa.preauth_claim_identity(p_id uuid,p_token bytea)
 RETURNS TABLE(email text) LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF current_database()<>'fleet_master_assignment_test'
 OR session_user<>'fleet_master_preauth_claim_ci'
 OR p_id IS NULL OR p_token IS NULL OR octet_length(p_token)<>32 THEN RETURN; END IF;
 RETURN QUERY SELECT lower(btrim(u.email))::text
 FROM fmr_mfa.preauth_operation x JOIN public.users u ON u.id=x.user_id
 WHERE x.operation_id=p_id AND x.token_digest=p_token AND x.claimed_at IS NULL
 AND x.created_at<=clock_timestamp() AND x.expires_at>clock_timestamp()
 AND u.status='approved' AND lower(btrim(u.email)) LIKE '%@example.invalid';
END $fn$;
ALTER FUNCTION fmr_mfa.preauth_claim_identity(uuid,bytea) OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON FUNCTION fmr_mfa.preauth_claim_identity(uuid,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.preauth_claim_identity(uuid,bytea) TO fleet_master_preauth_claim_ci;
-- Claim is deliberately NOT authentication. Return only the exact trusted
-- snapshot required by a future verifier, never a session or authorization.
CREATE FUNCTION fmr_mfa.claim_preauth(p_id uuid,p_token bytea,p_claim bytea)
 RETURNS TABLE(challenge_digest bytea,credential_id bytea,public_key bytea,sign_count text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE a record; k record; g record; candidate record; tick timestamptz;
BEGIN
 IF current_database()<>'fleet_master_assignment_test'
 OR session_user<>'fleet_master_preauth_claim_ci'
 OR p_id IS NULL OR p_token IS NULL OR octet_length(p_token)<>32
 OR p_claim IS NULL OR octet_length(p_claim)<>32 THEN RETURN; END IF;
 SELECT x.user_id,x.organization_id,x.membership_id INTO candidate
 FROM fmr_mfa.preauth_operation x WHERE x.operation_id=p_id AND x.token_digest=p_token;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM id FROM public.users WHERE id=candidate.user_id AND status='approved'
 AND lower(btrim(email)) LIKE '%@example.invalid' FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT m.role INTO a FROM public.organization_memberships m
 JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE m.user_id=candidate.user_id AND m.organization_id=candidate.organization_id
 AND m.membership_id=candidate.membership_id AND m.status='approved' AND o.status='active'
 AND m.role IN ('admin','Fleet Manager','Finance Manager')
 AND length(btrim(m.employee_id))>0 FOR SHARE OF m,o;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT c.credential_id,c.public_key,c.sign_count INTO k FROM fmr_mfa.credential c
 WHERE c.user_id=candidate.user_id AND NOT c.disabled FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO g FROM fmr_mfa.preauth_operation x
 WHERE x.operation_id=p_id AND x.token_digest=p_token AND x.user_id=candidate.user_id
 AND x.organization_id=candidate.organization_id AND x.membership_id=candidate.membership_id
 AND x.role=a.role AND x.credential_id=k.credential_id AND x.key_digest=sha256(k.public_key)
 FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 tick:=clock_timestamp();
 IF g.claimed_at IS NOT NULL OR g.created_at>tick OR g.expires_at<=tick
 OR g.generations IS DISTINCT FROM fmr_mfa.enrollment_generations(g.user_id,g.membership_id,g.organization_id)
 THEN RETURN; END IF;
 UPDATE fmr_mfa.preauth_operation x SET claimed_at=tick,claim_digest=p_claim
 WHERE x.operation_id=p_id AND x.claimed_at IS NULL;
 IF NOT FOUND THEN RETURN; END IF;
 RETURN QUERY SELECT g.challenge_digest,k.credential_id,k.public_key,k.sign_count::text;
END $fn$;
ALTER FUNCTION fmr_mfa.claim_preauth(uuid,bytea,bytea) OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON FUNCTION fmr_mfa.issue_preauth(integer,bigint,bigint,text,uuid,bytea,bytea,timestamptz),
 fmr_mfa.claim_preauth(uuid,bytea,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.issue_preauth(integer,bigint,bigint,text,uuid,bytea,bytea,timestamptz) TO fleet_master_preauth_issuer_ci;
GRANT EXECUTE ON FUNCTION fmr_mfa.claim_preauth(uuid,bytea,bytea) TO fleet_master_preauth_claim_ci;
-- No login assignment, no existing role grants, no direct table access.
-- No finalization function or mutation of credentials/user_sessions.
COMMIT;
