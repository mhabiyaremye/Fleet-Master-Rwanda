-- C5.1 independent database witness using the actual C4 finalizer.
-- All synthetic authority, session and tamper fixtures roll back.
BEGIN;
SET LOCAL lock_timeout='1500ms';
SET LOCAL statement_timeout='3000ms';
INSERT INTO public.users(email,password,role,status)
 VALUES(gen_random_uuid()::text||'@example.invalid','inert-synthetic-placeholder','Driver','approved') RETURNING id AS uid \gset
INSERT INTO public.organizations(display_name,slug,status)
 VALUES('Disposable finalizer fixture',gen_random_uuid()::text,'active') RETURNING organization_id AS org \gset
INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id)
 VALUES(:org,:uid,'admin','approved',gen_random_uuid()::text) RETURNING membership_id AS member \gset
INSERT INTO fmr_mfa.credential(user_id,credential_id,public_key,sign_count)
 VALUES(:uid,sha256(gen_random_uuid()::text::bytea),decode(repeat('42',91),'hex'),1)
 RETURNING encode(credential_id,'hex') AS cred,encode(sha256(public_key),'hex') AS keyhash \gset
SELECT gen_random_uuid() AS op,gen_random_uuid() AS sid,gen_random_uuid() AS version,
 encode(sha256(gen_random_uuid()::text::bytea),'hex') AS claim,
 encode(sha256(gen_random_uuid()::text::bytea),'hex') AS challenge,
 encode(sha256(gen_random_uuid()::text::bytea),'hex') AS digest \gset
WITH tick AS MATERIALIZED(SELECT clock_timestamp() AS t)
INSERT INTO fmr_mfa.preauth_operation(operation_id,token_digest,challenge_digest,user_id,organization_id,membership_id,role,credential_id,key_digest,generations,created_at,expires_at,claimed_at,claim_digest)
 SELECT :'op',sha256(gen_random_uuid()::text::bytea),decode(:'challenge','hex'),:uid,:org,:member,'admin',decode(:'cred','hex'),decode(:'keyhash','hex'),
 fmr_mfa.enrollment_generations(:uid,:member,:org),t,t+interval '2 minutes',t,decode(:'claim','hex') FROM tick;
SET SESSION AUTHORIZATION fleet_master_preauth_final_ci;
SELECT fmr_mfa.finalize_preauth(:'op',decode(:'claim','hex'),decode(:'challenge','hex'),decode(:'cred','hex'),decode(:'keyhash','hex'),1,2,:'sid',:'version',decode(:'digest','hex')) AS accepted \gset
\if :accepted
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;

-- Exact identity, digest, version, tenant, membership and role must match.
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT NOT fmr_mfa.check_session_assurance(gen_random_uuid(),:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT NOT fmr_mfa.check_session_assurance(:'sid',gen_random_uuid(),decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',sha256(gen_random_uuid()::text::bytea),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid+1,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org+1,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member+1,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'Fleet Manager') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'Finance Manager') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'Driver') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT NOT fmr_mfa.check_session_assurance(NULL,:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
-- Even postgres calling the exact routine is denied by the session-user fence.
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
\echo ADM06D2C5_EXACT_SESSION_BINDING_VERIFIED
-- A password-only opaque row with the same account, membership and role
-- cannot borrow the assurance belonging to a different session.
SELECT gen_random_uuid() AS unassured_sid,gen_random_uuid() AS unassured_version,
 encode(sha256(gen_random_uuid()::text::bytea),'hex') AS unassured_digest \gset
WITH tick AS MATERIALIZED(SELECT clock_timestamp() AS t)
INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at)
 SELECT :'unassured_sid',:uid,:org,:member,'opaque_v1',decode(:'unassured_digest','hex'),:'unassured_version',t,t,t+interval '8 hours' FROM tick;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT NOT fmr_mfa.check_session_assurance(:'unassured_sid',:'unassured_version',decode(:'unassured_digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
SELECT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
\echo ADM06D2C5_UNASSURED_SESSION_DENIED_VERIFIED
-- Independent generation and time changes tested under rollback-only savepoints.
SAVEPOINT benign_progression;
UPDATE fmr_mfa.credential SET sign_count=3 WHERE user_id=:uid;
UPDATE public.user_sessions SET last_activity_at=clock_timestamp() WHERE id=:'sid';
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
ROLLBACK TO SAVEPOINT benign_progression;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
\echo ADM06D2C5_BENIGN_ACTIVITY_COUNTER_VERIFIED
SAVEPOINT revoked;
UPDATE public.user_sessions SET revoked_at=clock_timestamp(),revocation_reason='user_logout' WHERE id=:'sid';
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
ROLLBACK TO SAVEPOINT revoked;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
SAVEPOINT account_restoration;
SELECT email AS old_email FROM public.users WHERE id=:uid \gset
UPDATE public.users SET email=gen_random_uuid()::text||'@example.invalid' WHERE id=:uid;
UPDATE public.users SET email=:'old_email' WHERE id=:uid;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
ROLLBACK TO SAVEPOINT account_restoration;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
SAVEPOINT role_restoration;
UPDATE public.organization_memberships SET role='Driver' WHERE membership_id=:member;
UPDATE public.organization_memberships SET role='admin' WHERE membership_id=:member;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
ROLLBACK TO SAVEPOINT role_restoration;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
SAVEPOINT tenant_restoration;
UPDATE public.organizations SET status='suspended' WHERE organization_id=:org;
UPDATE public.organizations SET status='active' WHERE organization_id=:org;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
ROLLBACK TO SAVEPOINT tenant_restoration;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
SAVEPOINT credential_restoration;
UPDATE fmr_mfa.credential SET disabled=true WHERE user_id=:uid;
UPDATE fmr_mfa.credential SET disabled=false WHERE user_id=:uid;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT NOT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
ROLLBACK TO SAVEPOINT credential_restoration;
SET SESSION AUTHORIZATION fleet_master_preauth_assurance_ci;
SELECT fmr_mfa.check_session_assurance(:'sid',:'version',decode(:'digest','hex'),:uid,:org,:member,'admin') AS valid \gset
\if :valid
\else
 SELECT 1/0;
\endif
RESET SESSION AUTHORIZATION;
\echo ADM06D2C5_RESTORED_AUTHORITY_DENIED_VERIFIED
ROLLBACK;
SELECT (
 NOT EXISTS(SELECT 1 FROM public.user_sessions WHERE id IN(:'sid',:'unassured_sid'))
 AND NOT EXISTS(SELECT 1 FROM public.users WHERE id=:uid)
 AND NOT EXISTS(SELECT 1 FROM public.organizations WHERE organization_id=:org)
 AND NOT EXISTS(SELECT 1 FROM fmr_mfa.credential WHERE user_id=:uid)
 AND NOT EXISTS(SELECT 1 FROM fmr_mfa.preauth_operation WHERE operation_id=:'op')
 AND NOT EXISTS(SELECT 1 FROM fmr_mfa.preauth_completion_receipt WHERE operation_id=:'op')
 AND NOT EXISTS(SELECT 1 FROM fmr_mfa.preauth_session_assurance WHERE operation_id=:'op')
) AS clean \gset
\if :clean
\else
 SELECT 1/0;
\endif
\echo ADM06D2C5_FIXTURE_ROLLBACK_VERIFIED
