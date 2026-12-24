-- C5.2 disposable transaction fence. Install only after C5.1 and the original regressions.
-- No production migration, runtime login, mount, or grant to an existing application role.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR to_regprocedure('fmr_mfa.check_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)') IS NULL
 THEN RAISE EXCEPTION 'Disposable assurance transaction only'; END IF;
END $guard$;

-- A credential's identity/absolute deadline is immutable. A revoked session
-- cannot be restored, and an idle/absolute-expired session cannot be touched
-- back to life. Normal forward activity and first revocation remain possible.
-- This is deliberately a disposable guard, not a production migration.
CREATE FUNCTION fmr_mfa.guard_c5_session_transition()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE tick timestamptz;
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR TG_TABLE_SCHEMA<>'public'
 OR TG_TABLE_NAME<>'user_sessions' OR TG_OP<>'UPDATE'
 THEN RAISE EXCEPTION 'Disposable session transition only'; END IF;
 IF OLD.credential_kind<>'opaque_v1' AND NEW.credential_kind<>'opaque_v1' THEN RETURN NEW; END IF;
 IF ROW(OLD.id,OLD.user_id,OLD.organization_id,OLD.membership_id,OLD.credential_kind,OLD.token_digest,
        OLD.session_version,OLD.created_at,OLD.expires_at)
 IS DISTINCT FROM ROW(NEW.id,NEW.user_id,NEW.organization_id,NEW.membership_id,NEW.credential_kind,NEW.token_digest,
        NEW.session_version,NEW.created_at,NEW.expires_at)
 THEN RAISE EXCEPTION 'Opaque identity is immutable' USING ERRCODE='P4093'; END IF;
 IF OLD.revoked_at IS NOT NULL AND ROW(OLD.revoked_at,OLD.revocation_reason)
 IS DISTINCT FROM ROW(NEW.revoked_at,NEW.revocation_reason)
 THEN RAISE EXCEPTION 'Opaque revocation is irreversible' USING ERRCODE='P4093'; END IF;
 tick:=clock_timestamp();
 IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
 AND (NOT isfinite(NEW.revoked_at) OR NEW.revoked_at<OLD.created_at OR NEW.revoked_at>tick)
 THEN RAISE EXCEPTION 'Invalid revocation time' USING ERRCODE='P4093'; END IF;
 IF OLD.last_activity_at IS DISTINCT FROM NEW.last_activity_at THEN
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NOT NULL
  OR OLD.expires_at<=tick OR OLD.last_activity_at<=tick-interval '10 minutes'
  OR NEW.last_activity_at IS NULL OR NOT isfinite(NEW.last_activity_at)
  OR NEW.last_activity_at<OLD.last_activity_at OR NEW.last_activity_at>tick
  OR NEW.last_activity_at>=OLD.expires_at
  THEN RAISE EXCEPTION 'Expired or invalid session activity' USING ERRCODE='P4093'; END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION fmr_mfa.guard_c5_session_transition() FROM PUBLIC;
CREATE TRIGGER c5_session_transition_guard BEFORE UPDATE ON public.user_sessions
 FOR EACH ROW EXECUTE FUNCTION fmr_mfa.guard_c5_session_transition();

CREATE ROLE fleet_master_preauth_tx_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA public,fmr_mfa TO fleet_master_preauth_tx_owner;
-- PostgreSQL row locks require UPDATE privilege on at least one column.
-- Exact lock-only column grants to a fresh NOLOGIN definer; the function
-- never changes these relations. All prior application role grants stay intact.
GRANT SELECT(id),UPDATE(firstname) ON public.users TO fleet_master_preauth_tx_owner;
GRANT SELECT(user_id,organization_id,membership_id),UPDATE(employee_id) ON public.organization_memberships TO fleet_master_preauth_tx_owner;
GRANT SELECT(organization_id),UPDATE(display_name) ON public.organizations TO fleet_master_preauth_tx_owner;
GRANT SELECT(user_id),UPDATE(sign_count) ON fmr_mfa.credential TO fleet_master_preauth_tx_owner;
GRANT SELECT(operation_id),UPDATE(consumed_at) ON fmr_mfa.preauth_operation TO fleet_master_preauth_tx_owner;
GRANT SELECT(operation_id,session_id,session_version,session_digest) ON fmr_mfa.preauth_completion_receipt TO fleet_master_preauth_tx_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,session_version,token_digest,credential_kind),
 UPDATE(last_activity_at) ON public.user_sessions TO fleet_master_preauth_tx_owner;
GRANT EXECUTE ON FUNCTION fmr_mfa.check_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)
 TO fleet_master_preauth_tx_owner;

-- Only the fixture effect table may receive a business write. It has no
-- application consumer; per-effect UUID uniqueness is fail-closed.
CREATE TABLE fmr_mfa.c5_transaction_witness (
 effect_id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES public.user_sessions(id)
);
REVOKE ALL ON fmr_mfa.c5_transaction_witness FROM PUBLIC;
GRANT INSERT(effect_id,session_id) ON fmr_mfa.c5_transaction_witness TO fleet_master_preauth_tx_owner;

CREATE FUNCTION fmr_mfa.lock_c5_session_assurance(
 p_sid uuid,p_version uuid,p_digest bytea,p_uid integer,p_org bigint,p_member bigint,p_role text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE op uuid;
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user NOT IN ('fleet_master_preauth_assurance_ci','fleet_master_c5_runtime_ci','fleet_master_c5_invitation_ci','fleet_master_c5_membership_ci')
 OR current_setting('transaction_isolation')<>'read committed'
 OR p_sid IS NULL OR p_version IS NULL OR p_digest IS NULL OR octet_length(p_digest)<>32
 OR p_uid IS NULL OR p_uid<=0 OR p_org IS NULL OR p_org<=0 OR p_member IS NULL OR p_member<=0
 OR p_role IS NULL OR p_role NOT IN ('admin','Fleet Manager','Finance Manager')
 THEN RETURN false; END IF;
 -- Resolve the immutable receipt, then lock in C4's existing order:
 -- account -> membership/organization -> credential -> operation -> session.
 -- Receipt and assurance are insert-only for the C4 finalizer; no login
 -- may mutate either. All fields and time are checked in a fresh statement
 -- after the last lock. Authority changes cannot slip between proof and work.
 SELECT r.operation_id INTO op FROM fmr_mfa.preauth_completion_receipt r
 WHERE r.session_id=p_sid AND r.session_version=p_version AND r.session_digest=p_digest;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM u.id FROM public.users u WHERE u.id=p_uid FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM m.membership_id FROM public.organization_memberships m JOIN public.organizations o
 ON o.organization_id=m.organization_id
 WHERE m.user_id=p_uid AND m.organization_id=p_org AND m.membership_id=p_member FOR SHARE OF m,o;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM k.user_id FROM fmr_mfa.credential k WHERE k.user_id=p_uid FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM g.operation_id FROM fmr_mfa.preauth_operation g WHERE g.operation_id=op FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM s.id FROM public.user_sessions s WHERE s.id=p_sid AND s.user_id=p_uid
 AND s.organization_id=p_org AND s.membership_id=p_member AND s.session_version=p_version
 AND s.token_digest=p_digest AND s.credential_kind='opaque_v1' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN fmr_mfa.check_session_assurance(p_sid,p_version,p_digest,p_uid,p_org,p_member,p_role);
END $fn$;
ALTER FUNCTION fmr_mfa.lock_c5_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)
 OWNER TO fleet_master_preauth_tx_owner;
REVOKE ALL ON FUNCTION fmr_mfa.lock_c5_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text) FROM PUBLIC;

-- Applies exactly one isolated fixture effect inside the caller's transaction.
-- There is no arbitrary SQL/callback argument and no transferable grant.
-- The final check must throw, not return false, after the first write.
CREATE FUNCTION fmr_mfa.execute_c5_assured_fixture(
 p_sid uuid,p_version uuid,p_digest bytea,p_uid integer,p_org bigint,p_member bigint,p_role text,p_effect uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF p_effect IS NULL OR NOT fmr_mfa.lock_c5_session_assurance(p_sid,p_version,p_digest,p_uid,p_org,p_member,p_role)
 THEN RETURN false; END IF;
 INSERT INTO fmr_mfa.c5_transaction_witness(effect_id,session_id) VALUES(p_effect,p_sid);
 IF NOT fmr_mfa.lock_c5_session_assurance(p_sid,p_version,p_digest,p_uid,p_org,p_member,p_role)
 THEN RAISE EXCEPTION 'Assured transaction changed' USING ERRCODE='P4094'; END IF;
 RETURN true;
END $fn$;
ALTER FUNCTION fmr_mfa.execute_c5_assured_fixture(uuid,uuid,bytea,integer,bigint,bigint,text,uuid)
 OWNER TO fleet_master_preauth_tx_owner;
REVOKE ALL ON FUNCTION fmr_mfa.execute_c5_assured_fixture(uuid,uuid,bytea,integer,bigint,bigint,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmr_mfa.execute_c5_assured_fixture(uuid,uuid,bytea,integer,bigint,bigint,text,uuid)
 TO fleet_master_preauth_assurance_ci;

DO $audit$
DECLARE e oid; o oid; snapshot_oid oid; locked_oid oid; execute_oid oid; rel record; col record; ns record;
BEGIN
 SELECT oid INTO STRICT e FROM pg_roles WHERE rolname='fleet_master_preauth_assurance_ci';
 SELECT oid INTO STRICT o FROM pg_roles WHERE rolname='fleet_master_preauth_tx_owner';
 snapshot_oid:='fmr_mfa.check_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)'::regprocedure;
 locked_oid:='fmr_mfa.lock_c5_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)'::regprocedure;
 execute_oid:='fmr_mfa.execute_c5_assured_fixture(uuid,uuid,bytea,integer,bigint,bigint,text,uuid)'::regprocedure;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE oid IN(e,o) AND
 (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member IN(e,o) OR roleid IN(e,o))
 OR has_database_privilege(e,current_database(),'CREATE') OR has_database_privilege(o,current_database(),'CREATE')
 THEN RAISE EXCEPTION 'Unsafe transaction roles'; END IF;
 FOR ns IN SELECT oid FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname<>'information_schema' LOOP
  IF has_schema_privilege(e,ns.oid,'CREATE') OR has_schema_privilege(o,ns.oid,'CREATE')
  THEN RAISE EXCEPTION 'Unexpected transaction schema CREATE'; END IF;
 END LOOP;
 IF (SELECT count(*) FROM pg_proc WHERE oid IN(locked_oid,execute_oid) AND proowner=o AND prosecdef
 AND coalesce(proconfig @> ARRAY['search_path=pg_catalog, pg_temp'],false))<>2
 OR NOT has_function_privilege(e,execute_oid,'EXECUTE')
 OR NOT has_function_privilege(o,snapshot_oid,'EXECUTE')
 OR has_function_privilege(e,locked_oid,'EXECUTE')
 OR EXISTS(SELECT 1 FROM pg_roles WHERE oid NOT IN(e,o) AND NOT rolsuper AND
 (has_function_privilege(oid,execute_oid,'EXECUTE') OR has_function_privilege(oid,locked_oid,'EXECUTE')))
 OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
 AND ((p.oid NOT IN(snapshot_oid,execute_oid) AND has_schema_privilege(e,n.oid,'USAGE') AND has_function_privilege(e,p.oid,'EXECUTE'))
 OR (p.oid NOT IN(snapshot_oid,locked_oid,execute_oid) AND has_schema_privilege(o,n.oid,'USAGE') AND has_function_privilege(o,p.oid,'EXECUTE'))))
 THEN RAISE EXCEPTION 'Unexpected assurance transaction routine capability'; END IF;
 FOR rel IN SELECT c.oid,c.relkind,n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema' LOOP
  IF rel.relkind='S' THEN
   IF has_sequence_privilege(e,rel.oid,'USAGE,SELECT,UPDATE') OR has_sequence_privilege(o,rel.oid,'USAGE,SELECT,UPDATE')
   THEN RAISE EXCEPTION 'Unexpected transaction sequence access'; END IF;
  ELSIF rel.relkind IN('r','p','v','m','f') THEN
   IF has_table_privilege(e,rel.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege(e,rel.oid,'SELECT,INSERT,UPDATE,REFERENCES')
   OR has_table_privilege(o,rel.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege(o,rel.oid,'REFERENCES')
   THEN RAISE EXCEPTION 'Unexpected transaction relation access'; END IF;
   FOR col IN SELECT attnum,attname FROM pg_attribute WHERE attrelid=rel.oid AND attnum>0 AND NOT attisdropped LOOP
    IF has_column_privilege(o,rel.oid,col.attnum,'UPDATE') AND
     (rel.nspname||'.'||rel.relname||'.'||col.attname) NOT IN
     ('public.users.firstname','public.organization_memberships.employee_id','public.organizations.display_name',
      'fmr_mfa.credential.sign_count','fmr_mfa.preauth_operation.consumed_at','public.user_sessions.last_activity_at')
    THEN RAISE EXCEPTION 'Unexpected transaction column update'; END IF;
    IF has_column_privilege(o,rel.oid,col.attnum,'INSERT') AND
     (rel.nspname||'.'||rel.relname||'.'||col.attname) NOT IN
     ('fmr_mfa.c5_transaction_witness.effect_id','fmr_mfa.c5_transaction_witness.session_id')
    THEN RAISE EXCEPTION 'Unexpected transaction column insert'; END IF;
    IF has_column_privilege(o,rel.oid,col.attnum,'SELECT') AND
     (rel.nspname||'.'||rel.relname||'.'||col.attname) NOT IN
     ('public.users.id','public.organization_memberships.user_id','public.organization_memberships.organization_id',
      'public.organization_memberships.membership_id','public.organizations.organization_id','fmr_mfa.credential.user_id',
      'fmr_mfa.preauth_operation.operation_id','fmr_mfa.preauth_completion_receipt.operation_id',
      'fmr_mfa.preauth_completion_receipt.session_id','fmr_mfa.preauth_completion_receipt.session_version',
      'fmr_mfa.preauth_completion_receipt.session_digest','public.user_sessions.id','public.user_sessions.user_id',
      'public.user_sessions.organization_id','public.user_sessions.membership_id','public.user_sessions.session_version',
      'public.user_sessions.token_digest','public.user_sessions.credential_kind')
    THEN RAISE EXCEPTION 'Unexpected transaction column read'; END IF;
   END LOOP;
  END IF;
 END LOOP;
 -- Receipt/assurance must not be mutable by a runtime login. The finalizer
 -- owner has insert rights only; the MFA table owner is NOLOGIN.
 IF EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolcanlogin AND NOT r.rolsuper AND
 (has_table_privilege(r.oid,'fmr_mfa.preauth_completion_receipt','UPDATE,DELETE,TRUNCATE')
  OR has_any_column_privilege(r.oid,'fmr_mfa.preauth_completion_receipt','UPDATE')
  OR has_table_privilege(r.oid,'fmr_mfa.preauth_session_assurance','UPDATE,DELETE,TRUNCATE')
  OR has_any_column_privilege(r.oid,'fmr_mfa.preauth_session_assurance','UPDATE')))
 THEN RAISE EXCEPTION 'Mutable assurance evidence exposed to login'; END IF;
END $audit$;
COMMIT;
\echo ADM06D2C5_TRANSACTION_CAPABILITY_VERIFIED
