-- Synthetic boundary witnesses only, run as provisioning postgres before regression.
-- Every seeded row and synthetic account is rolled back. No runtime grant or cleanup.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR EXISTS(SELECT 1 FROM fmr_mfa.preauth_operation)
 THEN RAISE EXCEPTION 'Capacity witness requires empty disposable preauth fixture'; END IF;
END $guard$;
INSERT INTO public.organizations(display_name,slug,status)
 VALUES('Disposable capacity witness',gen_random_uuid()::text,'active')
 RETURNING organization_id AS org \gset
INSERT INTO public.users(email,password,role,status)
 VALUES('capacity-a-'||gen_random_uuid()::text||'@example.invalid','synthetic-password-a','Driver','approved')
 RETURNING id AS a,email AS a_email \gset
INSERT INTO public.users(email,password,role,status)
 VALUES('capacity-b-'||gen_random_uuid()::text||'@example.invalid','synthetic-password-b','Driver','approved')
 RETURNING id AS b,email AS b_email \gset
INSERT INTO public.users(email,password,role,status)
 VALUES('capacity-c-'||gen_random_uuid()::text||'@example.invalid','synthetic-password-c','Driver','approved')
 RETURNING id AS c,email AS c_email \gset
INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id)
 SELECT :org,u,'admin','approved',gen_random_uuid()::text FROM (VALUES (:a),(:b),(:c)) q(u);
INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count)
 SELECT u,sha256(convert_to('credential-'||u,'UTF8')),
 decode(repeat('ab',91),'hex'),1 FROM (VALUES (:a),(:b),(:c)) q(u);
-- Delayed trusted issuance has only the remaining lifetime, not a fresh 120 seconds.
SELECT gen_random_uuid() AS expired_id,
 encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex') AS expired_token,
 encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex') AS expired_challenge \gset
SET SESSION AUTHORIZATION fleet_master_preauth_issuer_ci;
SELECT * FROM fmr_mfa.preauth_password_snapshot(:'a_email') \gset a_
SELECT (clock_timestamp()-interval '110 seconds')::text AS earlier \gset
SELECT 1/CASE WHEN count(*)=1 THEN 1 ELSE 0 END
 FROM fmr_mfa.issue_preauth(:a,:org,:a_account_generation,:'a_password_hash',
 :'expired_id',decode(:'expired_token','hex'),decode(:'expired_challenge','hex'),:'earlier');
RESET SESSION AUTHORIZATION;
SELECT 1/CASE WHEN count(*)=1 THEN 1 ELSE 0 END FROM fmr_mfa.preauth_operation
 WHERE operation_id=:'expired_id' AND created_at=:'earlier'::timestamptz
 AND expires_at=:'earlier'::timestamptz+interval '120 seconds';
SELECT pg_sleep(GREATEST(0,extract(epoch FROM expires_at-clock_timestamp()))+0.1)
 FROM fmr_mfa.preauth_operation WHERE operation_id=:'expired_id';
SET SESSION AUTHORIZATION fleet_master_preauth_claim_ci;
SELECT 1/CASE WHEN count(*)=0 THEN 1 ELSE 0 END
 FROM fmr_mfa.preauth_claim_identity(:'expired_id',decode(:'expired_token','hex'));
SELECT 1/CASE WHEN count(*)=0 THEN 1 ELSE 0 END
 FROM fmr_mfa.claim_preauth(:'expired_id',decode(:'expired_token','hex'),sha256(convert_to('claim-expired','UTF8')));
RESET SESSION AUTHORIZATION;
SELECT 1/CASE WHEN count(*)=1 THEN 1 ELSE 0 END FROM fmr_mfa.preauth_operation
 WHERE operation_id=:'expired_id' AND claimed_at IS NULL AND expires_at<=clock_timestamp();
\echo ADM06D2C2_EXPIRED_CLAIM_DENIED_VERIFIED
-- Seed inert rows with no real account binding to exercise exact global threshold.
-- All rows are transaction-local and rolled back, not deleted by an issuer.
SAVEPOINT active_capacity;
INSERT INTO fmr_mfa.preauth_operation(operation_id,token_digest,challenge_digest,user_id,organization_id,
 membership_id,role,credential_id,key_digest,generations,created_at,expires_at)
 SELECT gen_random_uuid(),sha256(convert_to('active-token-'||n,'UTF8')),
 sha256(convert_to('active-challenge-'||n,'UTF8')),-n,-1,-1,'admin',
 sha256(convert_to('active-credential-'||n,'UTF8')),sha256(convert_to('active-key-'||n,'UTF8')),
 ARRAY[0,0,0,0]::bigint[],t,t+interval '2 minutes'
 FROM generate_series(1,2047) n CROSS JOIN (SELECT clock_timestamp() t) q;
SET SESSION AUTHORIZATION fleet_master_preauth_issuer_ci;
SELECT * FROM fmr_mfa.preauth_password_snapshot(:'b_email') \gset b_
SELECT 1/CASE WHEN count(*)=1 THEN 1 ELSE 0 END
 FROM fmr_mfa.issue_preauth(:b,:org,:b_account_generation,:'b_password_hash',gen_random_uuid(),
 sha256(convert_to('active-last-token','UTF8')),sha256(convert_to('active-last-challenge','UTF8')),:'b_snapshot_at');
SELECT * FROM fmr_mfa.preauth_password_snapshot(:'c_email') \gset c_
SELECT 1/CASE WHEN count(*)=0 THEN 1 ELSE 0 END
 FROM fmr_mfa.issue_preauth(:c,:org,:c_account_generation,:'c_password_hash',gen_random_uuid(),
 sha256(convert_to('active-over-token','UTF8')),sha256(convert_to('active-over-challenge','UTF8')),:'c_snapshot_at');
RESET SESSION AUTHORIZATION;
SELECT 1/CASE WHEN count(*)=2048 THEN 1 ELSE 0 END
 FROM fmr_mfa.preauth_operation WHERE expires_at>clock_timestamp();
\echo ADM06D2C2_GLOBAL_CAPACITY_BOUNDARY_VERIFIED
ROLLBACK TO SAVEPOINT active_capacity;
-- 8190 expired inert rows plus the original expired fence = 8191 retained.
INSERT INTO fmr_mfa.preauth_operation(operation_id,token_digest,challenge_digest,user_id,organization_id,
 membership_id,role,credential_id,key_digest,generations,created_at,expires_at)
 SELECT gen_random_uuid(),sha256(convert_to('retained-token-'||n,'UTF8')),
 sha256(convert_to('retained-challenge-'||n,'UTF8')),-n,-1,-1,'admin',
 sha256(convert_to('retained-credential-'||n,'UTF8')),sha256(convert_to('retained-key-'||n,'UTF8')),
 ARRAY[0,0,0,0]::bigint[],t,t+interval '2 minutes'
 FROM generate_series(1,8190) n CROSS JOIN (SELECT clock_timestamp()-interval '3 minutes' t) q;
SET SESSION AUTHORIZATION fleet_master_preauth_issuer_ci;
SELECT * FROM fmr_mfa.preauth_password_snapshot(:'b_email') \gset b_
SELECT 1/CASE WHEN count(*)=1 THEN 1 ELSE 0 END
 FROM fmr_mfa.issue_preauth(:b,:org,:b_account_generation,:'b_password_hash',gen_random_uuid(),
 sha256(convert_to('retained-last-token','UTF8')),sha256(convert_to('retained-last-challenge','UTF8')),:'b_snapshot_at');
SELECT * FROM fmr_mfa.preauth_password_snapshot(:'c_email') \gset c_
SELECT 1/CASE WHEN count(*)=0 THEN 1 ELSE 0 END
 FROM fmr_mfa.issue_preauth(:c,:org,:c_account_generation,:'c_password_hash',gen_random_uuid(),
 sha256(convert_to('retained-over-token','UTF8')),sha256(convert_to('retained-over-challenge','UTF8')),:'c_snapshot_at');
RESET SESSION AUTHORIZATION;
SELECT 1/CASE WHEN count(*)=8192 AND count(*) FILTER(WHERE operation_id=:'expired_id')=1
 AND count(*) FILTER(WHERE expires_at>clock_timestamp())=1 THEN 1 ELSE 0 END
 FROM fmr_mfa.preauth_operation;
SELECT 1/CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM public.user_sessions WHERE user_id IN (:a,:b,:c);
\echo ADM06D2C2_RETENTION_CAPACITY_FENCE_VERIFIED
ROLLBACK;
SELECT 1/CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM fmr_mfa.preauth_operation;
\echo ADM06D2C2_CAPACITY_FIXTURE_ROLLBACK_VERIFIED
