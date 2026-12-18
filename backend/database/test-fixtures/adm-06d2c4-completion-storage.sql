-- Disposable C4 storage boundary. Not a production migration or session issuer.
-- The record is private, non-authorizing evidence. No runtime reader or writer
-- is granted access; a later restricted finalizer must revalidate authority
-- and write session/counter/assurance/receipt atomically.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR to_regclass('fmr_mfa.preauth_operation') IS NULL
 THEN RAISE EXCEPTION 'Disposable completion storage only'; END IF;
END $guard$;
-- Tie completion to the exact existing claim, not merely an account or tenant.
ALTER TABLE fmr_mfa.preauth_operation ADD CONSTRAINT preauth_operation_claim_binding_unique
 UNIQUE (operation_id,claim_digest);
CREATE TABLE fmr_mfa.preauth_completion_receipt (
 operation_id uuid PRIMARY KEY,
 claim_digest bytea NOT NULL CHECK(octet_length(claim_digest)=32),
 session_id uuid NOT NULL UNIQUE,
 session_version uuid NOT NULL UNIQUE,
 session_digest bytea NOT NULL UNIQUE CHECK(octet_length(session_digest)=32),
 verified_counter bigint NOT NULL CHECK(verified_counter BETWEEN 1 AND 4294967295),
 completed_at timestamptz NOT NULL CHECK(isfinite(completed_at)),
 CONSTRAINT preauth_completion_exact_claim FOREIGN KEY(operation_id,claim_digest)
  REFERENCES fmr_mfa.preauth_operation(operation_id,claim_digest),
 CONSTRAINT preauth_completion_exact_session FOREIGN KEY(session_id)
  REFERENCES public.user_sessions(id)
);
ALTER TABLE fmr_mfa.preauth_completion_receipt OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON fmr_mfa.preauth_completion_receipt FROM PUBLIC;
-- No new grants on the receipt or existing relations. Verify effective access,
-- including column-level privileges, for every current runtime/CI login.
DO $audit$
DECLARE r record; rel regclass:='fmr_mfa.preauth_completion_receipt'::regclass;
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='fleet_master_mfa_owner'
  AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb))
 THEN RAISE EXCEPTION 'Unsafe completion owner'; END IF;
 IF (SELECT count(*) FROM pg_constraint WHERE conrelid=rel AND contype='f')<>2
 OR (SELECT count(*) FROM pg_constraint WHERE conrelid=rel AND contype='u')<>3
 OR (SELECT count(*) FROM pg_constraint WHERE conrelid=rel AND contype='p')<>1
 THEN RAISE EXCEPTION 'Incomplete receipt identity constraints'; END IF;
 FOR r IN SELECT oid,rolname FROM pg_roles
 WHERE rolcanlogin AND NOT rolsuper LOOP
  IF has_table_privilege(r.oid,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege(r.oid,rel,'SELECT,INSERT,UPDATE,REFERENCES')
  THEN RAISE EXCEPTION 'Unexpected completion receipt access: %',r.rolname; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_class c, LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
 WHERE c.oid=rel AND a.grantee=0)
 THEN RAISE EXCEPTION 'Unexpected PUBLIC completion access'; END IF;
END $audit$;
COMMIT;
\echo ADM06D2C4_PRIVATE_COMPLETION_STORAGE_VERIFIED
